"""Scoped bridge to the installed AXON library. JSON stdin/stdout; no provider calls."""
from __future__ import annotations

import contextlib
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import sys
from datetime import datetime, timezone

MAX_FILE = 1_000_000
ALLOWED = {'.py', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.md'}
DENIED = {'.git', '.axon', 'node_modules', '.venv', 'venv', 'site-packages'}


def safe_path(root: Path, relative: str) -> Path:
    local = Path(relative)
    if not relative or local.is_absolute() or '..' in local.parts or any(p in DENIED for p in local.parts):
        raise ValueError('Caminho de índice fora do escopo do projeto.')
    target = (root / local).resolve()
    if not target.is_relative_to(root) or target == root:
        raise ValueError('Arquivo fora do escopo do projeto.')
    return target


def index_path(root: Path) -> Path:
    target = (root / '.axon' / 'axon.db').resolve()
    if not target.is_relative_to(root):
        raise ValueError('O índice Axon aponta para fora do projeto.')
    return target


def readonly(root: Path):
    file = index_path(root)
    if not file.is_file():
        raise ValueError('Índice Axon não encontrado nesta pasta. Use Criar índice.')
    connection = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True, timeout=3)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA query_only=ON')
    connection.execute('BEGIN')
    return connection


def status(root: Path, version: str) -> dict:
    result = dict(instalado=True, versao=version, indexado=False, arquivos=0,
                  simbolos=0, decisoes=0, ultima_indexacao=None, aviso=None)
    if not index_path(root).is_file():
        result['aviso'] = 'Esta pasta ainda não possui índice próprio. Índices de pastas-pai não são usados automaticamente.'
        return result
    with readonly(root) as conn:
        result['arquivos'] = conn.execute('SELECT COUNT(*) FROM files').fetchone()[0]
        result['simbolos'] = conn.execute("SELECT COUNT(*) FROM nodes WHERE kind NOT IN ('file','directory','project','library')").fetchone()[0]
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'memories' in tables:
            result['decisoes'] = conn.execute("SELECT COUNT(*) FROM memories WHERE kind='decision' AND status='active'").fetchone()[0]
        row = conn.execute('SELECT value FROM kv WHERE key=?', ('last_index',)).fetchone()
        if row:
            stamp = json.loads(row[0]).get('at')
            if stamp:
                result['ultima_indexacao'] = datetime.fromtimestamp(stamp, timezone.utc).isoformat()
    result['indexado'] = True
    return result


def context(root: Path, request: dict) -> dict:
    from axon.config import Config
    from axon.graph import Graph
    from axon.memory import redact
    from axon.search import hybrid_search
    from axon.store import Store

    # Inherit the query methods, without calling Store.__init__ (which migrates/writes).
    class ReadOnlyStore(Store):
        def __init__(self):
            self.db = readonly(root)

    store = ReadOnlyStore()
    warnings, sources, decisions = [], [], []
    try:
        result = hybrid_search(store, Config.load(root), request['query'], limit=16,
                               kinds={'function', 'method', 'class', 'interface', 'type'})
        graph = Graph(store)
        for node in result['results']:
            if len(sources) >= 4:
                break
            relative = node.get('path')
            try:
                file = safe_path(root, relative)
                if file.suffix.lower() not in ALLOWED or file.stat().st_size > MAX_FILE:
                    continue
                raw = file.read_bytes()
                indexed = store.db.execute('SELECT hash,status FROM files WHERE path=?', (relative,)).fetchone()
                if not indexed or hashlib.sha1(raw).hexdigest() != indexed['hash']:
                    warnings.append('Arquivo alterado desde a indexação; atualize o índice: ' + relative)
                    continue
                if indexed['status'] != 'ok':
                    warnings.append('Parsing parcial no índice: ' + relative)
                try:
                    text = raw.decode('utf-8-sig')
                except UnicodeDecodeError:
                    text = raw.decode('cp1252', errors='replace')
                start = max(1, int(node.get('start_line') or 1))
                end = min(int(node.get('end_line') or start), start + 24)
                lines = text.splitlines()
                snippet = '\n'.join(f'{i+1}: {line}' for i, line in enumerate(lines[start-1:end], start-1))
                # Graph metadata is kept in this project and bounded separately from snippets.
                def neighbors(items):
                    names = []
                    for item in items:
                        item_node = item.get('node', item)
                        try:
                            safe_path(root, item_node.get('path', ''))
                        except (ValueError, TypeError):
                            continue
                        names.append(redact(str(item_node.get('qualname') or item_node.get('name', '')))[:100])
                        if len(names) == 4:
                            break
                    return names
                sources.append(dict(caminho=relative, nome=redact(str(node.get('qualname') or node['name']))[:160],
                    linha=start, assinatura=redact(node.get('signature') or '')[:200], codigo=redact(snippet)[:1600],
                    chamadores=neighbors(graph.callers(node['id'])), dependencias=neighbors(graph.callees(node['id']))))
            except (ValueError, OSError, TypeError):
                warnings.append('Um resultado inacessível ou fora do escopo foi omitido.')
        if request.get('decisions'):
            # FTS-only decision recall avoids the write-on-read vector cache and excludes chats.
            terms = [term for term in ''.join(c if c.isalnum() else ' ' for c in request['query']).split() if len(term)>2][:12]
            tables = {row[0] for row in store.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if terms and {'memories', 'memories_fts'}.issubset(tables):
                match = ' OR '.join('"' + term + '"*' for term in terms)
                rows = store.db.execute("""SELECT m.id,m.title,m.content,m.rationale FROM memories_fts
                    JOIN memories m ON m.id=memories_fts.rowid WHERE memories_fts MATCH ?
                    AND m.kind='decision' AND m.status='active' ORDER BY bm25(memories_fts) LIMIT 2""", (match,))
                decisions = [dict(id=row['id'], titulo=redact(row['title'] or '')[:140],
                    decisao=redact(row['content'] or '')[:600], motivo=redact(row['rationale'] or '')[:400]) for row in rows]
        if not sources and not decisions:
            warnings.append('Nenhum contexto relevante encontrado. O agente poderá investigar o projeto pelas ferramentas disponíveis.')
        return dict(fontes=sources, decisoes=decisions, avisos=list(dict.fromkeys(warnings))[:6])
    finally:
        store.close()


def update_index(root: Path):
    import os
    from axon.config import Config
    from axon.scanner import _build_spec
    from axon.indexer import index_project, open_store
    cfg = Config.load(root)
    index_path(root)  # reject an index symlink outside the chosen project
    spec = _build_spec(root, cfg)
    # The upstream scanner hashes files. Reject source symlinks before allowing it to read.
    for folder, directories, filenames in os.walk(root, followlinks=False):
        base = Path(folder)
        keep = []
        for name in directories:
            directory = base/name
            if spec.match_file(directory.relative_to(root).as_posix()+'/'):
                continue
            if directory.is_symlink() or getattr(directory, 'is_junction', lambda: False)():
                raise ValueError('Exclua links de diretório das regras do Axon antes de indexar: ' + directory.relative_to(root).as_posix())
            keep.append(name)
        directories[:] = keep
        for name in filenames:
            file = base/name
            relative = file.relative_to(root).as_posix()
            if file.suffix.lower() in ALLOWED and not spec.match_file(relative):
                safe_path(root, relative)
    if not (root/'.axon').exists():
        cfg.save(root)
    store = open_store(root)
    try:
        index_project(root, cfg, store)
    finally:
        store.close()


def main():
    request = json.loads(sys.stdin.read(100_000))
    root = Path(request['root'])
    if not root.is_absolute():
        raise ValueError('Diretório absoluto obrigatório.')
    root = root.resolve(strict=True)
    if not root.is_dir():
        raise ValueError('Projeto inacessível.')
    try:
        from axon import __version__
    except ImportError:
        if request['operation'] != 'status':
            raise ValueError('O Axon não está instalado neste Python. Instale o pacote local e reabra o Octopus.')
        return dict(instalado=False, versao=None, indexado=False, arquivos=0, simbolos=0,
            decisoes=0, ultima_indexacao=None, aviso='O Axon não está instalado neste Python. Instale o pacote local e reabra o Octopus.')
    operation = request['operation']
    if operation == 'status':
        return status(root, __version__)
    if operation == 'context':
        return context(root, request)
    if operation == 'index':
        update_index(root)
        return status(root, __version__)
    raise ValueError('Operação Axon desconhecida.')


try:
    # Third-party libraries must not interleave logging with the JSON transport.
    with contextlib.redirect_stdout(io.StringIO()):
        result = main()
    print(json.dumps({'ok': True, 'result': result}, ensure_ascii=False))
except Exception as error:
    print(json.dumps({'ok': False, 'error': str(error)}, ensure_ascii=False))
    sys.exit(1)

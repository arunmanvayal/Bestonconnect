#!/usr/bin/env bash
# Run only on a trusted runner. Credentials are supplied by its secret manager.
set -euo pipefail
umask 077
: "${PGHOST:?Set PGHOST in the runner secrets}"
: "${PGDATABASE:?Set PGDATABASE in the runner secrets}"
: "${PGUSER:?Set PGUSER in the runner secrets}"
: "${PGPASSWORD:?Set PGPASSWORD in the runner secrets}"
: "${SUPABASE_URL:?Set SUPABASE_URL in the runner secrets}"
: "${SUPABASE_SERVICE_ROLE_KEY:?Set Storage service key in the runner secrets}"
: "${AGE_RECIPIENT:?Set the age PUBLIC encryption recipient}"
: "${BACKUP_DIR:?Set a private backup destination}"
export PGSSLMODE="${PGSSLMODE:-require}"
for command in pg_dump python3 age tar sha256sum; do command -v "$command" >/dev/null; done
if [[ -n "${BACKUP_REMOTE:-}" ]]; then command -v rclone >/dev/null; fi
mkdir -p "$BACKUP_DIR"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
name="beston-full-$stamp.tar.age"
# libpq reads the protected environment; no password appears on the command line.
pg_dump --format=custom --no-owner --no-acl --file="$work/database.dump"
export BESTON_BACKUP_WORK="$work"
python3 - <<'PY'
import os, json, hashlib, urllib.request, urllib.parse
from pathlib import Path
root=Path(os.environ['BESTON_BACKUP_WORK'])
base=os.environ['SUPABASE_URL'].rstrip('/')+'/storage/v1'
key=os.environ['SUPABASE_SERVICE_ROLE_KEY']
if not base.startswith('https://'): raise RuntimeError('HTTPS required')
headers={'apikey':key,'Authorization':'Bearer '+key,'Content-Type':'application/json'}
def request(path, body=None):
    req=urllib.request.Request(base+path, data=None if body is None else json.dumps(body).encode(), headers=headers)
    return urllib.request.urlopen(req, timeout=120)
manifest=[]
with request('/bucket') as response: buckets=json.load(response)
(root/'buckets.json').write_text(json.dumps(buckets,indent=2))
def safe_path(bucket,name):
    parts=[bucket]+name.split('/')
    if any(p in ('','..','.') or '\\' in p for p in parts): raise RuntimeError('Unsafe object path')
    return root.joinpath('storage',*parts)
def walk(bucket,prefix=''):
    offset=0
    while True:
        with request('/object/list/'+urllib.parse.quote(bucket,safe=''), {'prefix':prefix,'limit':100,'offset':offset,'sortBy':{'column':'name','order':'asc'}}) as response: entries=json.load(response)
        if not isinstance(entries,list): raise RuntimeError('Storage listing failed')
        for entry in entries:
            name=(prefix+'/' if prefix else '')+entry['name']
            if not entry.get('id'): walk(bucket,name); continue
            target=safe_path(bucket,name); target.parent.mkdir(parents=True,exist_ok=True)
            digest=hashlib.sha256()
            with request('/object/'+urllib.parse.quote(bucket,safe='')+'/'+urllib.parse.quote(name,safe='/')) as response, target.open('wb') as output:
                while True:
                    block=response.read(1024*1024)
                    if not block: break
                    digest.update(block); output.write(block)
            manifest.append({'bucket':bucket,'path':name,'sha256':digest.hexdigest(),'bytes':target.stat().st_size})
        if len(entries)<100: return
        offset+=100
for bucket in buckets: walk(bucket['id'])
(root/'storage-manifest.json').write_text(json.dumps(manifest,indent=2))
with (root/'checksums.sha256').open('w') as out:
    for file in sorted(root.rglob('*')):
        if file.is_file() and file.name!='checksums.sha256':
            digest=hashlib.sha256()
            with file.open('rb') as source:
                for block in iter(lambda:source.read(1024*1024),b''): digest.update(block)
            out.write(digest.hexdigest()+'  '+file.relative_to(root).as_posix()+'\n')
PY
# Plaintext exists only in a private temporary directory and is removed on exit.
tar -C "$work" -cf - . | age --recipient "$AGE_RECIPIENT" --output "$BACKUP_DIR/$name.partial"
mv "$BACKUP_DIR/$name.partial" "$BACKUP_DIR/$name"
sha256sum "$BACKUP_DIR/$name" > "$BACKUP_DIR/$name.sha256"
if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  rclone copyto "$BACKUP_DIR/$name" "$BACKUP_REMOTE/$name"
  # Check the encrypted bytes after uploading; do not update latest on failure.
  rclone cat "$BACKUP_REMOTE/$name" | sha256sum | cut -d' ' -f1 > "$work/remote.hash"
  sha256sum "$BACKUP_DIR/$name" | cut -d' ' -f1 > "$work/local.hash"
  cmp "$work/remote.hash" "$work/local.hash"
  rclone copyto "$BACKUP_DIR/$name.sha256" "$BACKUP_REMOTE/$name.sha256"
fi
printf '%s\n' "$name" > "$BACKUP_DIR/latest-success.txt.partial"
mv "$BACKUP_DIR/latest-success.txt.partial" "$BACKUP_DIR/latest-success.txt"
if [[ -n "${BACKUP_REMOTE:-}" ]]; then rclone copyto "$BACKUP_DIR/latest-success.txt" "$BACKUP_REMOTE/latest-success.txt"; fi
printf 'Completed encrypted backup: %s\n' "$name"

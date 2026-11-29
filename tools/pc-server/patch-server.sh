#!/bin/sh
# Gera ~/.stremio-server/server-patched.js a partir do server.js do pacote.
# Roda a cada inicio do servico (ExecStartPre), entao sobrevive a atualizacoes do pacote.
# Correcoes:
#  1. inatividade das conversoes HLS: 120 s -> 1 h (retomar apos pausa longa)
#  2. master.m3u8 sem faixas de legenda: o player da TV LG (webOS 4) trava ao
#     pular no tempo com muitas legendas; o Kai Timeworn busca as legendas sozinho.
exec python3 - <<'EOF'
import os, sys
src = "/usr/share/stremio-service/server.js"
dst = os.path.expanduser("~/.stremio-server/server-patched.js")
code = open(src, encoding="utf-8").read()
patches = [
    ("inatividade HLS = 1 h",
     "touched.getTime() < Date.now() - 12e4",
     "touched.getTime() < Date.now() - 36e5"),
    ("legendas fora do master.m3u8",
     'subtitles = streams.filter((({track: track}) => "subtitle" === track))',
     "subtitles = []"),
]
for name, old, new in patches:
    if code.count(old) == 1:
        code = code.replace(old, new)
        print("server.js corrigido: " + name)
    else:
        print("AVISO: padrao nao encontrado (" + name + "); correcao ignorada", file=sys.stderr)
tmp = dst + ".tmp"
open(tmp, "w", encoding="utf-8").write(code)
os.replace(tmp, dst)
EOF

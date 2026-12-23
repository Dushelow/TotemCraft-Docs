#!/usr/bin/env python3
"""Данные для маршрутов на онлайн-карте. Мир только читает, игру не трогает.

  tc_ways.py            ветки метро Незерхаба и порталы у мест карты -> ways.json     таймер tc-days, раз в сутки, секунд 6
  tc_ways.py show       то же, но показать и ничего не записывать
  tc_ways.py land       рельеф для пути пешком и на лодке -> land.bin (gzip)          таймер tc-land, раз в месяц, минут 7

Места карты берём с сайта (map?list): добавили город в админ-панели, завтра маршрут ведёт к его порталу.
Не вышло (сайт молчит, мир после обновления хранится иначе): остаётся прежний файл. Нет файла совсем: карта строит путь по прямой.
"""
import gzip, json, math, os, re, struct, sys, time, urllib.request, zlib

import tc_data as T

SITE = 'https://totemcraft.net/map?list'
HUB = 1000      # ближе к нулевым координатам порталы не ищем: там ходят через Незерхаб
NEAR = 400      # дальше от места портал уже не его
GAP = 28        # такие дыры в дороге переезжают, больше: дорога кончилась
MIN = 12        # короче: не ветка, а украшение
LEVEL = (28, 34)  # высота Незерхаба и его веток
ROOF = 127      # порталы на крыше Незера не берём: официально ездят по метро
ICE = {'minecraft:packed_ice', 'minecraft:blue_ice'}
N = 625         # рельеф: 625 на 625 клеток по 32 блока от -10000 -10000. Байт на клетку: старшие 2 бита вода (0-3), младшие 6 высота по 4 блока от 40
AT = [(i // 7, i % 7 * 9) for i in (z * 16 + x for z in (1, 5, 9, 13) for x in (2, 6, 10, 14))]   # 16 столбцов из 256 хватает: клетка берёт их из четырёх чанков
MAPS = [m + b'\x00\x00\x00%' for m in (b'MOTION_BLOCKING', b'MOTION_BLOCKING_NO_LEAVES', b'OCEAN_FLOOR')]
LONGS = struct.Struct('>37Q').unpack_from
hyp = lambda a, b, c, d: math.hypot(a - c, b - d)


def world(dim, kind, *r):
    return T.path(T.CONF['world'], 'dimensions/minecraft', dim, kind, *(['r.%s.%s.mca' % r] if r else []))


# ---------- метро и порталы ----------
def nbt(b):
    i=0
    def rd(f):
        nonlocal i; s=struct.calcsize(f); v=struct.unpack_from(f,b,i)[0]; i+=s; return v
    def st():
        nonlocal i; n=rd('>H'); v=b[i:i+n].decode('utf8','replace'); i+=n; return v
    def val(t):
        nonlocal i
        if t in (1,2,3,4,5,6): return rd({1:'>b',2:'>h',3:'>i',4:'>q',5:'>f',6:'>d'}[t])
        if t==7: n=rd('>i'); i+=n; return None
        if t==8: return st()
        if t==9: k=rd('>b'); n=rd('>i'); return [val(k) for _ in range(n)]
        if t==10:
            o={}
            while True:
                k=rd('>b')
                if k==0: return o
                m=st(); o[m]=val(k)
        if t==11: n=rd('>i'); v=struct.unpack_from('>%di'%n,b,i); i+=4*n; return list(v)
        if t==12: n=rd('>i'); v=struct.unpack_from('>%dQ'%n,b,i); i+=8*n; return v
        raise ValueError(t)
    t=rd('>b'); st(); return val(t)

def portal_blocks(d,rx,rz):
    try: b=open(world(d, 'poi', rx, rz),'rb').read()
    except FileNotFoundError: return []
    out=[]
    for k in range(1024):
        if len(b)<8192: break
        o=int.from_bytes(b[k*4:k*4+3],'big')*4096
        if not o or o+5>len(b): continue
        n=int.from_bytes(b[o:o+4],'big'); c=b[o+4]; raw=b[o+5:o+4+n]
        try: raw=zlib.decompress(raw) if c==2 else gzip.decompress(raw) if c==1 else raw if c==3 else None
        except Exception: continue
        if not raw or b'nether_portal' not in raw: continue
        for s in nbt(raw).get('Sections',{}).values():
            for r in s.get('Records',[]):
                if r.get('type')=='minecraft:nether_portal': out.append(tuple(r['pos']))
    return out
def groups(pts):
    pts=set(pts); g=[]
    while pts:
        q=[pts.pop()]; c=list(q)
        while q:
            x,y,z=q.pop()
            for a in [(x+i,y+j,z+k) for i in(-1,0,1) for j in(-1,0,1) for k in(-1,0,1)]:
                if a in pts: pts.remove(a); q.append(a); c.append(a)
        g.append((round(sum(p[0] for p in c)/len(c)),min(p[1] for p in c),round(sum(p[2] for p in c)/len(c))))
    return g
def cells(sec):
    bs=sec.get('block_states') or {}; pal=[p if isinstance(p,str) else p.get('Name') or p.get('id') or p.get('') or '?' for p in bs.get('palette',[])]; ids={i for i,p in enumerate(pal) if p in ICE}
    if not ids: return
    if len(pal)==1:
        for k in range(4096): yield k,pal[0]
        return
    bits=max(4,(len(pal)-1).bit_length()); per=64//bits; m=(1<<bits)-1; d=bs['data']
    for k in range(4096):
        v=(d[k//per]>>(k%per*bits))&m
        if v in ids: yield k,pal[v]

def runs(cells):
    """Прямые куски вдоль X: [поперечная, начало, конец]. Дыры до GAP переезжают, сдвиг дороги вбок до 3 блоков не новая ветка"""
    rows={}; out=[]
    for x,z in cells: rows.setdefault(z,[]).append(x)
    for z,xs in rows.items():
        xs.sort(); a=0
        for k in range(1,len(xs)+1):
            if k==len(xs) or xs[k]-xs[k-1]>GAP:
                if k-a>=MIN and (k-a)*2>=xs[k-1]-xs[a]: out.append([z,xs[a],xs[k-1]])
                a=k
    out.sort(key=lambda r:r[1]-r[2]); done=[]
    for z,a,b in out:
        for d in done:
            if abs(d[0]-z)<=3 and a<=d[2]+GAP and b>=d[1]-GAP: d[1]=min(d[1],a); d[2]=max(d[2],b); break
        else: done.append([z,a,b])
    return done
def metro():
    """Ветки метро: лёд на уровне Незерхаба, до которого от нуля можно доехать. Отрезки [x1, z1, x2, z2]. Крыша Незера и чужие дороги не входят"""
    ice=set()
    for f in os.listdir(world('the_nether', 'region')):
        m=re.fullmatch(r'r\.(-?\d+)\.(-?\d+)\.mca',f)
        if not m or not(-3<=int(m[1])<=2 and -3<=int(m[2])<=2): continue
        b=open(world('the_nether', 'region', m[1], m[2]), 'rb').read()
        for k in range(1024 if len(b)>8192 else 0):
            o=int.from_bytes(b[k*4:k*4+3],'big')*4096; n=int.from_bytes(b[o:o+4],'big') if o else 0
            if not o or b[o+4]!=2: continue
            raw=zlib.decompress(b[o+5:o+4+n])
            if not any(q.encode() in raw for q in ICE): continue
            cx,cz=int(m[1])*32+k%32,int(m[2])*32+k//32
            for s in nbt(raw).get('sections',[]):
                if s['Y']*16>LEVEL[1] or s['Y']*16+15<LEVEL[0]: continue
                for c,_ in cells(s):
                    if LEVEL[0]<=s['Y']*16+(c>>8)<=LEVEL[1]: ice.add((cx*16+(c&15),cz*16+(c>>4&15)))
    zero=lambda v: 0 if abs(v)<=3 else v
    def line(q,a,b): return [zero(q),0 if zero(q)==0 and 0<a<=40 else a,0 if zero(q)==0 and -40<=b<0 else b]   # у самого нуля площадь, а не лёд
    L=[(a,q,b,q) for q,a,b in (line(*r) for r in runs(ice))]+[(q,a,q,b) for q,a,b in (line(*r) for r in runs({(z,x) for x,z in ice}))]
    gap=lambda s,t: max(max(s[0],t[0])-min(s[2],t[2]),max(s[1],t[1])-min(s[3],t[3]))
    ok=[s for s in L if gap(s,(0,0,0,0))<=3]; rest=[s for s in L if s not in ok]
    while True:
        new=[s for s in rest if any(gap(s,t)<=6 for t in ok)]
        if not new: return ok
        ok+=new; rest=[s for s in rest if s not in new]
def portals(P):
    N=[]
    for f in os.listdir(world('the_nether', 'poi')):
        m=re.fullmatch(r'r\.(-?\d+)\.(-?\d+)\.mca',f)
        if m: N+=portal_blocks('the_nether',int(m[1]),int(m[2]))
    N=[g for g in groups(N) if g[1]<ROOF]; cache={}; out={}
    def over(x,z,r):
        o=[]
        for rx in range((x-r)>>9,((x+r)>>9)+1):
            for rz in range((z-r)>>9,((z+r)>>9)+1):
                if (rx,rz) not in cache: cache[rx,rz]=portal_blocks('overworld',rx,rz)
                o+=cache[rx,rz]
        return [g for g in groups(o) if hyp(g[0],g[2],x,z)<=r]
    for p in P:
        x,z=p['x'],p['z']; best=[]
        if hyp(x,z,0,0)<HUB: continue
        for o in over(x,z,NEAR):
            n=min(N,key=lambda q:hyp(q[0],q[2],o[0]/8,o[2]/8))
            if hyp(n[0],n[2],o[0]/8,o[2]/8)>17: continue
            back=min(over(n[0]*8,n[2]*8,130),key=lambda q:math.dist(q,(n[0]*8,n[1],n[2]*8)),default=None)
            if back==o: best.append((hyp(o[0],o[2],x,z)+max(0,50-o[1])*3,o,n))   # глубоко под землёй выходить хуже, чем пройти лишнее
        if best: b=min(best); out[p['id']]=[b[1],b[2]]
    return out

# ---------- рельеф ----------
def heights(rx, rz):
    """{(cx, cz): (сколько столбцов из 16 под водой, высота)}. Высоты лежат в чанке готовыми, блоки разбирать не нужно"""
    try: fd = os.open(world('overworld', 'region', rx, rz), os.O_RDONLY)
    except FileNotFoundError: return {}
    n = os.fstat(fd).st_size; b = os.pread(fd, n, 0); os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED); os.close(fd); out = {}
    for k in range(1024 if n > 8192 else 0):
        o = int.from_bytes(b[k * 4:k * 4 + 3], 'big') * 4096
        if not o: continue
        try: raw = zlib.decompress(b[o + 5:o + 4 + int.from_bytes(b[o:o + 4], 'big')], 47)
        except zlib.error: continue   # чанк как раз пишет игра
        i = raw.rfind(b'\nHeightmaps'); at = [raw.find(m, i) for m in MAPS]
        if i < 0 or min(at) < 0: continue
        top, land, floor = (LONGS(raw, a + len(m)) for a, m in zip(at, MAPS))
        out[rx * 32 + k % 32, rz * 32 + k // 32] = sum((top[q] >> s & 511) > (floor[q] >> s & 511) for q, s in AT), sorted(land[q] >> s & 511 for q, s in AT)[8] - 65
    return out

def pack(chunks):
    out = bytearray(N * N)
    for z in range(N):
        for x in range(N):
            c = [chunks[k] for k in ((a - 625 + x * 2, b - 625 + z * 2) for a in (0, 1) for b in (0, 1)) if k in chunks]
            w = sum(q[0] for q in c) / len(c) / 16 if c else 1; h = sum(q[1] for q in c) / len(c) if c else 62
            out[z * N + x] = round(w * 3) << 6 | max(0, min(63, round((h - 40) / 4)))
    return bytes(out)


# ---------- запуск ----------
def places():
    q = urllib.request.Request(SITE, headers={'User-Agent': 'tc-data'})
    with urllib.request.urlopen(q, timeout=20) as r: P = json.load(r)
    return [{'id': str(p['id']), 'x': int(p['x']), 'z': int(p['z'])} for p in P][:500]


def ways(P):
    o = {'metro': metro(), 'portals': portals(P)}
    if not o['metro']: raise SystemExit('веток метро не нашлось, оставляю прежний файл')
    return o


def land():
    all_ = {}
    for rz in range(-20, 20):
        for rx in range(-20, 20): all_.update(heights(rx, rz)); time.sleep(.02)   # паузы: игра важнее
    if len(all_) < 700000: raise SystemExit(f'прочитано чанков: {len(all_)}, это меньше половины мира, оставляю прежний файл')
    return pack(all_)


if __name__ == '__main__':
    T.CONF.update(T.read_json(os.environ.get('TC_CONF', '/etc/tc-site.json')) or {})
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'land': T.write(T.pub('land.bin'), gzip.compress(land(), 9, mtime=0))   # 390 КБ превращаются в 145
    elif cmd == 'show': print(json.dumps(ways(places()), ensure_ascii=False))
    else: T.write(T.pub('ways.json'), ways(places()))

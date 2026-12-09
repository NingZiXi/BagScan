# 需要: KiCad 10 已开启 IPC API 并打开一块板子; pip install kicad-python
import time, json
from kipy import KiCad
from kipy.board_types import FootprintInstance
k=KiCad()
print('version', k.get_version())
b=k.get_board()
t=time.time(); fps=b.get_footprints(); print('footprints',len(fps),'%.2fs'%(time.time()-t))
f=fps[0]
print('attrs', [a for a in dir(f) if not a.startswith('_')])
rows=[]
for f in fps:
    fields={}
    try:
        for tf in f.texts_and_fields: pass
    except Exception as e: pass
    rows.append((f.reference_field.text.value, f.value_field.text.value, str(f.layer), f.position.x/1e6, f.position.y/1e6, f.orientation.degrees))
for r in rows[:8]: print(r)

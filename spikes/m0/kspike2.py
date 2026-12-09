# 需要: KiCad 10 已开启 IPC API 并打开一块板子; pip install kicad-python
from kipy import KiCad
k=KiCad(); b=k.get_board()
fps={f.reference_field.text.value:f for f in b.get_footprints()}
f=fps['U5']
print('fields', [(getattr(x,'name',None), getattr(getattr(x,'text',None),'value',None)) for x in f.texts_and_fields][:12])
d=f.definition
print('def attrs',[a for a in dir(d) if not a.startswith('_')])
print('pads',len(d.pads), 'shapes', len(d.shapes))
print('board methods',[m for m in dir(b) if any(s in m for s in ('select','bound','highlight','interactive','zoom','view'))])
try:
    bb=b.get_item_bounding_box(f); print('bbox',bb)
except Exception as e: print('bbox err',e)
b.clear_selection()
sel=b.add_to_selection([fps['C4'],fps['C6'],fps['C9']])
print('selection now',[x.reference_field.text.value for x in b.get_selection() if hasattr(x,'reference_field')])

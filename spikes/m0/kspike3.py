# 需要: KiCad 10 已开启 IPC API 并打开一块板子; pip install kicad-python
import json
from kipy import KiCad
qr=json.load(open(__import__('pathlib').Path(__file__).resolve().parents[2]/'_local'/'m0-data'/'qr_found.json'))
bypm={v['pm'].replace(' ','').upper():c for c,v in qr.items()}
b=KiCad().get_board()
hit,miss,nompn=[],[],[]
for f in b.get_footprints():
    ref=f.reference_field.text.value
    fl={getattr(x,'name',None):getattr(getattr(x,'text',None),'value',None) for x in f.texts_and_fields}
    mpn=(fl.get('MPN') or '').replace(' ','').upper()
    if not mpn: nompn.append(ref); continue
    (hit if mpn in bypm else miss).append((ref,mpn,bypm.get(mpn,'')))
print('MPN命中',len(hit),hit)
print('MPN未命中',len(miss),miss)
print('无MPN',nompn)
b.clear_selection()

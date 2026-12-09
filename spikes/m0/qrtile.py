# 用法: cd 到存放立创料袋照片的目录, python qrtile.py  (依赖: pip install zxing-cpp pillow)
import zxingcpp,glob,sys,time
from PIL import Image, ImageOps
tot=set()
for f in sorted(glob.glob('IMG2026120809*.jpg')):
    t=time.time()
    im=ImageOps.exif_transpose(Image.open(f)).convert('L')
    W,H=im.size; found={}
    for T,S in [(None,1),(1024,2),(768,3)]:
        if T is None: tiles=[(0,0,W,H)]
        else:
            st=T//2; tiles=[(x,y,min(x+T,W),min(y+T,H)) for y in range(0,H-st,st) for x in range(0,W-st,st)]
        for b in tiles:
            c=im.crop(b)
            if S>1: c=c.resize((c.width*S,c.height*S),Image.LANCZOS)
            for r in zxingcpp.read_barcodes(c):
                if r.text.startswith('{on:'):
                    pc=r.text.split('pc:')[1].split(',')[0]
                    found.setdefault(pc,r.text)
    tot|=set(found)
    print(f,len(found),'%.0fs'%(time.time()-t))
print('unique C-numbers total',len(tot))

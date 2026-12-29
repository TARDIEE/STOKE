"""Spark: original silent performance loops. References stay unmodified. Pillow + numpy."""
from pathlib import Path
import math, sys
import numpy as np
from PIL import Image as I, ImageDraw as D, ImageFilter as F
ROOT=Path(__file__).resolve().parents[1]
SRC=ROOT/'public/spark'
OUT=SRC/'acting'; N=384; S=640; fps=16
tau=math.tau
def lerp(a,b,t):return a+(b-a)*t
def clamp(t):return max(0,min(1,t))
def smooth(t):
 t=clamp(t);return t*t*(3-2*t)
def curve(t,keys):
 for (a,x),(b,y) in zip(keys,keys[1:]):
  if t<=b: return lerp(x,y,smooth((t-a)/(b-a)))
 return keys[-1][1]
def bump(t,c,w):return max(0,1-abs(t-c)/w)
def blink(t,centers):
 return max(.045,1-max((smooth(bump(t,c,.030)) for c in centers),default=0))
def star(d,x,y,r,c,angle=0):
 pts=[]
 for k in range(8):
  a=k*math.pi/4+angle;rr=r if k%2==0 else r*.33
  pts.append((x+math.cos(a)*rr,y+math.sin(a)*rr))
 d.polygon(pts,fill=c)
def clean(src,eyes,mouth):
 plate=src.copy(); slices=[]
 for x,y,rx,ry in eyes+[mouth]:
  box=(x-rx,y-ry,x+rx,y+ry);patch=src.crop(box);w,h=patch.size
  mask=I.new('L',(w,h));D.Draw(mask).ellipse((1,1,w-2,h-2),fill=255);mask=mask.filter(F.GaussianBlur(1.4))
  patch.putalpha(mask);slices.append((x,y,patch))
  # Seed skin by horizontally interpolating adjacent fur strips, retaining the fur texture.
  a=np.asarray(src.crop((x-rx-9,y-ry,x-rx-1,y+ry)).resize((w,h),I.Resampling.BICUBIC)).astype(float)
  b=np.asarray(src.crop((x+rx+1,y-ry,x+rx+9,y+ry)).resize((w,h),I.Resampling.BICUBIC)).astype(float)
  u=np.linspace(0,1,w)[None,:,None]
  infill=I.fromarray(np.uint8(a*(1-u)+b*u))
  plate.paste(infill,box,mask)
 return plate,slices
def feature(img,x,y,p,sx,sy,dx,dy):
 sw=max(2,round(p.width*sx));sh=max(2,round(p.height*sy))
 q=p.resize((sw,sh),I.Resampling.LANCZOS);img.alpha_composite(q,(round(x+dx-sw/2),round(y+dy-sh/2)))
# Grid inverse skinning: each gaussian is a handle with a smooth influence over adjacent fur.
axis=np.arange(0,S+1,8);X,Y=np.meshgrid(axis,axis);X=X.astype(float);Y=Y.astype(float)
def mesh(image,handles):
 xx=X.copy();yy=Y.copy()
 for x,y,rx,ry,dx,dy in handles:
  g=np.exp(-1.55*((X-x-dx*.55)**2/rx**2+(Y-y-dy*.55)**2/ry**2))
  xx-=dx*g; yy-=dy*g
 # output raw MESH sampling, ordered NW SW SE NE
 pts=np.stack((xx[:-1,:-1],yy[:-1,:-1],xx[1:,:-1],yy[1:,:-1],xx[1:,1:],yy[1:,1:],xx[:-1,1:],yy[:-1,1:]),axis=-1)
 corners=np.stack((X[:-1,:-1],Y[:-1,:-1],X[1:,1:],Y[1:,1:]),axis=-1).astype(int)
 return image.transform((S,S),I.Transform.MESH,list(zip(map(tuple,corners.reshape(-1,4).tolist()),map(tuple,pts.reshape(-1,8).tolist()))),I.Resampling.BILINEAR)
def trajectory(t,points):
 return (curve(t,[(a,p[0]) for a,p in points]),curve(t,[(a,p[1]) for a,p in points]))
def comet(canvas,t,pts,r=12,trail=.10,kind=0):
 if not pts[0][0]<=t<=pts[-1][0]:return
 samples=[trajectory(max(pts[0][0],t-trail*(1-j/14)),pts) for j in range(15)]
 # bright ribbon with fading violet-orange tip
 e=I.new('RGBA',canvas.size);d=D.Draw(e)
 for j,(p,q) in enumerate(zip(samples,samples[1:])):
  d.line((p,q),fill=(255,171+int(j*3),70,30+j*9),width=2+j//3)
 x,y=samples[-1];star(d,x,y,r*1.35,(255,165,54,145),-.1+t*2);star(d,x,y,r,(255,231,133,255),-.1+t*2);star(d,x,y,r*.48,(255,255,242,255),-.1+t*2)
 canvas.alpha_composite(e)
def make(mode,filename,eyes,mouth,dur):
 original=I.open(SRC/(filename+'.webp')).convert('RGBA')
 plate,layers=clean(original,eyes,mouth);frames=[]
 for i in range(round(fps*dur)):
  t=i/(fps*dur);s=math.sin(t*tau);cx=320;foot=573;zoom=.82;rot=0;oy=1.4*s;wide=1.;tall=1.
  ex=0;ey=0;smile=1;smile_y=1
  bg=I.new('RGBA',(S,S));bd=D.Draw(bg);front=I.new('RGBA',(S,S));fd=D.Draw(front)
  handles=[(334,84,137,148,6*math.sin(t*tau+.5),2*s)]
  if mode=='welcome':
   # The comet teases Spark, springing backward before the overhead volley.
   pts=[(0,(-28,310)),(.14,(152,260)),(.28,(199,206)),(.43,(425,146)),(.53,(505,267)),(.65,(542,127)),(.79,(598,73)),(.85,(697,44))]
   comet(bg,t,pts,14)
   aim=curve(t,[(0,0),(.12,-8),(.28,-5),(.48,7),(.62,9),(.8,6),(1,0)])
   wind=curve(t,[(0,0),(.20,0),(.37,1),(.49,-.6),(.54,-1.25),(.62,.20),(.72,0),(.79,-.45),(.86,.22),(.94,0),(1,0)])
   ex=aim;ey=curve(t,[(0,0),(.22,-3),(.42,-7),(.55,-3),(.73,-6),(1,0)])
   rot=-wind*4;wide=1+wind*.025;tall=1-wind*.035
   handles += [(505,263,68,91,-42*wind,-31*max(0,-wind)+20*max(0,wind)),(459,335,62,58,-10*wind,-5*wind),(148,423,80,78,8*wind,16*wind),(298,145,140,118,8*wind,12*wind)]
   closed=blink(t,[.11,.542,.861]);smile=1+.18*max(0,-wind);smile_y=1+.28*max(0,-wind)
   b=clamp((t-.52)/.12)
   if 0<b<1:
    for k in range(6):
     a=-2.2+k*.61;ra=10+b*41
     fd.line((505+math.cos(a)*ra,267+math.sin(a)*ra,505+math.cos(a)*(ra+12*(1-b)),267+math.sin(a)*(ra+12*(1-b))),fill=(255,224,131,round(240*(1-b))),width=4)
  elif mode=='focus':
   # Four cursive marks, nib lift and an actual curling page; refocus for the next line.
   write=clamp(t/.58);pen=math.sin(write*tau*4.2)*math.sin(write*math.pi)
   nib=math.sin(write*tau*8.4)*math.sin(write*math.pi)
   turn=math.sin(clamp((t-.60)/.25)*math.pi);turn=turn if .60<t<.85 else 0
   line=math.sin(write*math.pi);ex=-3+4*pen;ey=5+3*line-9*turn
   closed=blink(t,[.61,.94]);rot=.75*line-1.4*turn
   handles +=[(455,340,63,65,12*pen-9*line,-7*nib-14*turn),(437,415,70,65,9*pen-5*line,-4*nib-10*turn),(292,292,155,105,2*pen,5*line),(213,424,65,63,-6*turn,-12*turn),(325,392,90,57,0,4*line)]
   smile_y=.87+.13*turn;smile=.95+.09*turn
   # Page splits at the spine and lifts in perspective. Never covers the student's face.
   if turn>.015:
    p=clamp((t-.6)/.25);sp=(333,397);a=(417-160*p,365-34*turn);b=(414-165*p,376-33*turn)
    fd.polygon([sp,(a[0]-24,a[1]-4),a,b,(352,398)],fill=(255,224,159,247))
    fd.line((sp,(a[0]-24,a[1]-4),a),fill=(255,249,221,255),width=3)
    fd.line((343,394,a[0]-6,a[1]+6),fill=(207,149,95,245),width=2)
  else:
   # Shoulder wind-up, elastic launch, unexpected single star landing askew above the head.
   crouch=curve(t,[(0,0),(.13,.22),(.30,1),(.38,-.6),(.43,-.3),(.60,0),(.69,.60),(.77,-.18),(.85,0),(1,0)])
   jump=curve(t,[(0,0),(.29,0),(.42,1),(.50,1.1),(.69,0),(.75,.12),(.82,0),(1,0)])
   wide=1+.13*crouch;tall=1-.15*crouch;oy=-73*jump+1.4*s;rot=-8*jump+2*crouch;zoom=.75
   ex=curve(t,[(0,0),(.29,-4),(.45,-2),(.57,4),(.72,7),(.84,0),(1,0)])
   ey=-8*jump-4*max(0,math.sin(clamp((t-.65)/.30)*math.pi))
   handles +=[(160,339,71,72,18*crouch-23*jump,32*crouch-28*jump),(507,298,63,88,-21*crouch+16*jump,29*crouch-38*jump),(229,526,78,75,-12*jump,24*jump),(379,526,85,72,21*jump,-14*jump),(316,75,132,110,33*jump,22*crouch)]
   closed=blink(t,[.255,.691,.925]);smile=1+.23*jump;smile_y=1-.52*max(0,crouch)+.15*jump
   # Elliptical shockwave on landing; points radiate rather than float aimlessly.
   for start,col in [(.33,(255,204,96)),(.681,(200,129,255))]:
    q=(t-start)/.23
    if 0<=q<=1:
     r=30+q*172;bd.arc((320-r,572-r*.18,320+r,572+r*.18),2,358,fill=(*col,round(190*(1-q))),width=max(1,round(5*(1-q))))
     for k in range(9):
      a=math.pi*(1.08+.84*k/8);x=320+math.cos(a)*(63+q*163);y=550+math.sin(a)*(79+q*170)
      star(bd,x,y,2+4*(1-q),(*col,round(190*(1-q))),q+k)
   # Spark tosses one star, which falls on his nose, bounces and winks out.
   pts=[(.38,(449,325)),(.49,(493,124)),(.56,(453,95)),(.63,(383,154)),(.69,(364,340)),(.73,(382,293)),(.80,(457,300)),(.91,(674,218))]
   comet(front,t,pts,15,.05)
  im=plate.copy()
  for k,(x,y,p) in enumerate(layers[:2]):feature(im,x,y,p,1+.07*(1-closed),closed,ex,ey)
  x,y,p=layers[2];feature(im,x,y,p,smile,smile_y,ex*.48,ey*.28)
  im=mesh(im,handles)
  if mode=='focus':im.alpha_composite(front);front=I.new('RGBA',(S,S))
  # Full-body motion follows a foot pivot. Destination-to-source affine, not translation CSS.
  a=math.radians(rot);c=math.cos(a);sn=math.sin(a);zx=zoom*wide;zy=zoom*tall
  M=(c/zx,sn/zx,cx-(c*cx+sn*(foot+oy))/zx,-sn/zy,c/zy,foot-(-sn*cx+c*(foot+oy))/zy)
  im=im.transform((S,S),I.Transform.AFFINE,M,I.Resampling.BICUBIC);bg.alpha_composite(im);bg.alpha_composite(front)
  frames.append(bg.resize((N,N),I.Resampling.LANCZOS))
 frames[0].save(OUT/(mode+'.webp'),save_all=True,append_images=frames[1:],duration=[round(1000*(i+1)/fps)-round(1000*i/fps) for i in range(len(frames))],loop=0,quality=80,method=4,minimize_size=False)
 print(mode,len(frames),flush=True)
if __name__=='__main__':
 OUT.mkdir(parents=True,exist_ok=True)
 modes={'welcome':('ember',[(286,301,25,31),(403,286,23,31)],(351,317,27,16),4.),'focus':('study',[(284,299,24,31),(392,288,22,31)],(342,322,25,20),4.5),'win':('cosmic',[(277,301,27,36),(395,286,26,35)],(341,318,26,26),3.5)}
 for mode in sys.argv[1:] or modes:make(mode,*modes[mode])

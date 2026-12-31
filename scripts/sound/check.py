# Looks at what make.py recorded (nothing silent, loops that close, no tune twice) and writes components/casino/slotLoops.ts. Run from the project folder.
import json,glob,subprocess,numpy as np,itertools,sys
I={};F=[]
for p in glob.glob('scripts/sound/info*.json'): a,b=json.load(open(p)); I.update(a); F+=b
sys.path.insert(0,'scripts/sound'); from specs import GAMES
print(len(I),'games; missing',[g['id'] for g in GAMES if g['id'] not in I])
print('different tunes',len({json.dumps([f['tune'],f['onsets']]) for f in F}),'| different (style,key,bpm)',len({(f['style'],f['key'],f['bpm']) for f in F}),'| instruments+style',len({(g['style'],g['lead'],g['second'],g['freelead']) for g in GAMES}))
near=[(a['id'],b['id']) for a,b in itertools.combinations(F,2) if a['tune'][:16]==b['tune'][:16]]; print('same beginning',near)
bad=[];sizes=[]
def dec(p,ch): return np.frombuffer(subprocess.run(['ffmpeg','-loglevel','error','-i',p,'-f','f32le','-ac',str(ch),'-ar','32000','-'],capture_output=True).stdout,np.float32).reshape(-1,ch)
for g in I:
    for k in ('base','free'):
        x=dec(f'public/slots/snd/{g}/{k}.mp3',2); L=int(I[g][k]*32000); s=16000
        if len(x)<L+2*s-1600: bad.append((g,k,'short',len(x)/32000,I[g][k])); continue
        a=x[s:s+3200]; b=x[s+L:s+L+3200]; e=np.sqrt(((a-b)**2).mean())/np.sqrt((a**2).mean()+1e-9) # the same moment, a round later
        r=np.sqrt((x**2).mean())
        win=[np.sqrt((x[i:i+16000]**2).mean()) for i in range(0,len(x)-16000,16000)]
        if e>.35 or r<.05 or r>.16 or min(win)<.008 or np.abs(x).max()>.999: bad.append((g,k,'seam %.2f rms %.3f quietest %.3f peak %.2f'%(e,r,min(win),np.abs(x).max())))
    y=dec(f'public/slots/snd/{g}/fx.mp3',1)[:,0]
    for n,(a,d) in dict(intro=(0,3.4),spin=(3.5,1.1),stop0=(4.7,.4),stop4=(6.7,.4),win=(7.2,1.5),big=(8.8,6),wild=(14.9,1.3),scatter=(16.3,1.3),bonus=(17.7,3.2),feature=(21,1.4)).items():
        z=y[int(a*32000):int((a+d)*32000)]
        if np.abs(z).max()<.12: bad.append((g,n,'quiet',float(np.abs(z).max())))
print(len(bad),'to look at'); [print(b) for b in bad[:30]]
open('components/casino/slotLoops.ts','w').write('// Written by scripts/sound/make.py: how long one round of the music lasts (base game, free spins), in seconds.\nexport const LOOPS: Record<string, [number, number]> = {\n'+''.join(f"  '{g['id']}': [{I[g['id']]['base']}, {I[g['id']]['free']}],\n" for g in GAMES if g['id'] in I)+'};\n')

import math
M = {'normal': [[1,0,0],[0,1,0],[0,0,1]],
 'protan': [[0.152286,1.052583,-0.204868],[0.114503,0.786281,0.099216],[-0.003882,-0.048116,1.051998]],
 'deutan': [[0.367322,0.860646,-0.227968],[0.280085,0.672501,0.047413],[-0.011820,0.042940,0.968881]],
 'tritan': [[1.255528,-0.076749,-0.178779],[-0.078411,0.930809,0.147602],[0.004733,0.691367,0.303900]]}
def lin(c): c/=255; return c/12.92 if c<=0.04045 else ((c+0.055)/1.055)**2.4
def unlin(c): c=max(0,min(1,c)); return 255*(12.92*c if c<=0.0031308 else 1.055*c**(1/2.4)-0.055)
def hexrgb(h): return [int(h[i:i+2],16) for i in (0,2,4)]
def sim(h,k):
    l=[lin(x) for x in hexrgb(h)]; m=M[k]; return [unlin(sum(m[i][j]*l[j] for j in range(3))) for i in range(3)]
def lab(rgb):
    r,g,b=[lin(x) for x in rgb]
    X=(0.4124*r+0.3576*g+0.1805*b)/0.95047; Y=0.2126*r+0.7152*g+0.0722*b; Z=(0.0193*r+0.1192*g+0.9505*b)/1.08883
    f=lambda t: t**(1/3) if t>0.008856 else 7.787*t+16/116
    return (116*f(Y)-16, 500*(f(X)-f(Y)), 200*(f(Y)-f(Z)))
def dE(a,b): return math.dist(lab(a),lab(b))
def lum(h):
    r,g,b=[lin(x) for x in hexrgb(h)]; return 0.2126*r+0.7152*g+0.0722*b
pairs={'Moon & Ember (now)':('7FB8D8','F28E2B'),'Frost & Gold':('9FD7F5','F2C94C'),'Violet & Amber':('A98BE0','FFB347'),
'Sea & Coral':('5EC8C8','FF7F6E'),'Ice & Crimson':('BFE3F2','E0484F'),'Jade & Plum':('63D29B','C46BC9'),'Azure & Sun':('5AA9FF','FFD23F')}
bg=(0x24,0x23,0x2A)
for n,(w,b) in pairs.items():
    out=[f"{k[:3]} {dE(sim(w,k),sim(b,k)):5.1f}" for k in M]
    cw=(lum(w)+0.05)/(lum('24232A')+0.05); cb=(lum(b)+0.05)/(lum('24232A')+0.05)
    print(f"{n:20s}", ' | '.join(out), f"| contrast on dark bg w {cw:4.1f} b {cb:4.1f}")

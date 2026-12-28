// Offline color studies. A moving optical surface lit by long studio lights
// and a wind-driven sea. Outputs raw RGB frames, with no external assets.
// Build with C++17 and OpenMP. See README for rendering commands.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <algorithm>
#include <vector>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif
using namespace std;
struct RGB {
    float r,g,b;
    RGB operator+(RGB o) const { return {r+o.r,g+o.g,b+o.b}; }
    RGB operator*(float a) const { return {r*a,g*a,b*a}; }
};
float sat(float x){ return clamp(x,0.f,1.f); }
float sq(float a){return a*a;}
float glow(float d,float size){return 1/(1+sq(d/size));}
RGB mix(RGB a, RGB b, float k){return a*(1-k)+b*k;}
float smooth(float d){ float k=sat(d); return k*k*(3-2*k); }
const RGB gold{1,.51f,.13f}, cyan{.05f,.85f,.85f}, pink{1,.18f,.3f};
RGB glass(float x,float y,float t) {
    x=x*1.6f-.8f; y-=.5f;
    // Warp the substrate first. Normals across each bevel bend the
    // reflected strip lights in a different direction.
    float sweep=.055f*sin(t+2*x)-.028f*cos(t-3*y);
    float u=x+.125f*sin(3*y+.5f*sin(t))+sweep;
    float v=y+.46f*x+.12f*sin(3.7f*x+1.3f+.34f*cos(t))+sweep;
    float plane=v-.29f*atan(2.1f*u+.5f);
    float phase=plane+.043f*sin(6*u+t)+.11f*cos(3*u+2.7f);
    RGB c=mix({.007f,.008f,.038f},{.085f,.042f,.155f},smooth(.45f-1.25f*y-.6f*x));
    c=c+cyan*(.14f*glow(v-.2f,.35f)*glow(x-.54f,.35f));
    c=c+pink*(.34f*glow(phase+.25f,.25f)*glow(x+.13f,.20f));
    for(int i=0;i<4;i++) {
        float lane=i*.206f-.31f;
        float d=phase-lane+.086f*sin(4.7f*u+1.8f*i+.34f*cos(t))+.05f*sin(2.6f*u-t+.76f*i);
        float bend=sin(3.25f*u+.88f*i+.75f*sin(t+.34f*i));
        float mx=u+.24f*cos(3.2f*v+.8f*cos(t)+i);
        float k=glow(d,.061f);
        RGB edge=mix({.11f,.28f,1},cyan,smooth(.55f+.67f*bend));
        RGB amber=mix(gold,pink,smooth(.48f+.55f*cos(u*5+i+t)));
        RGB tint=mix(amber,edge,smooth(.52f+mx*1.35f+.32f*sin(i*3.2f)));
        c=c+tint*(.12f*k);
        if(d<0)continue;
        float a=sqrt(d/.23f);
        float n=a+.36f*bend+.14f*sin(t+u*4+i);
        float z=.48f+.55f*sin(3*u+.8f*i+.3f*cos(t));
        RGB face=mix({.018f,.012f,.048f},{.014f,.09f,.18f},smooth(x+.5f));
        face=face+tint*(.67f*glow(n-.37f,.25f)+.17f*glow(n-.87f,.16f));
        face=face+amber*(.66f*glow(a-.43f-.24f*bend,.04f)*smooth(1-z));
        face=face+edge*(.61f*glow(n-.59f,.11f)*smooth(z));
        face=face+RGB{.82f,.94f,1}*(glow(n-.25f,.026f)*(.13f+.75f*glow(mx-.24f,.24f)));
        face=face+RGB{1,.7f,.5f}*(glow(n-.106f,.006f)*.65f);
        face=face+RGB{.28f,.49f,1}*(glow(n-.20f,.003f)*.72f);
        float fresnel=glow(a,.25f);
        face=face+tint*(fresnel*.72f);
        face=face+RGB{1,.93f,.87f}*(glow(d,.0014f)*(.17f+.83f*glow(bend,.49f)));
        c=mix(c,face,.91f);
    }
    return c;
}
float lattice(int x,int y) {
    unsigned a=unsigned(x)*14586107u+unsigned(y)*17486321u;
    a^=a>>15;a*=0x7feb352du;a^=a>>16;
    return (a&65535)*(.000015258789f);
}
float noise(float x,float y) {
    int a=int(floor(x)),b=int(floor(y));
    float u=smooth(x-a),v=smooth(y-b);
    return (1-u)*((1-v)*lattice(a,b)+v*lattice(a,b+1))+u*((1-v)*lattice(a+1,b)+v*lattice(a+1,b+1));
}
RGB sea(float x,float y,float t){
    x=x*1.6f-.8f;
    float dy=y-.483f;
    float sx=x-.083f,sy=dy+.086f;
    float sun=sqrt(sx*sx+sy*sy);
    RGB horizon{1,.52f,.33f};
    RGB c=mix(horizon,{.098f,.067f,.236f},smooth(-dy*1.93f));
    c=c+gold*(.48f*glow(sun,.16f));
    float cloud=0,s=1.8f;
    for(int i=0;i<7;i++) {
        cloud+=(noise((x+.014f*cos(t))*s,(dy+.005f*sin(t))*s*6.f)-.48f)*(1.4f/s);
        s*=2;
    }
    c=mix(c,{.39f,.21f,.37f},sat((cloud-.06f)*2.9f)*smooth(-dy*11));
    c=c+RGB{1,.82f,.53f}*(smooth((.049f-sun)*1200)+.27f*glow(sun,.083f));
    for(int k=0;k<4;k++) {
        float u=x+.54f*k;
        float h=0,sc=5;
        for(int i=0;i<8;i++) {
            h+=noise(u*sc,k*7.f)*.54f/sc;
            sc*=2;
        }
        h*=smooth(abs(sx+.1f*k)*2.4f+.13f)*(1.f-.21f*k);
        if (dy> -h+.003f*k) c=mix({.72f,.34f,.38f},{.118f,.095f,.211f},.3f*k);
    }
    if(dy<0)return c;
    // Sum wave slopes in perspective. Each period closes on an integer
    // harmonic, including the reflected sun and the short capillary waves.
    float z=.76f/(dy+.022f),u=x*z,v=z;
    float nx=0,nz=0,scale=2.6f,amp=.124f;
    for(int i=0;i<10;i++) {
        float a=i*2.4f+.51f;
        float ca=cos(a),sa=sin(a);
        float phase=(ca*u+sa*v)*scale+(i%4+1)*t;
        float q=sin(phase+.86f*sin(scale*.63f*(u*sa-v*ca)-t));
        nx+=ca*amp*q;
        nz+=sa*amp*q;
        scale*=1.47f;
        amp*=.885f;
    }
    float hx=nx*dy*1.65f;
    float sky=sat(.49f-dy*1.08f+nz*(.67f+dy*.8f));
    RGB water=mix({.018f,.023f,.094f},{.477f,.249f,.344f},sky);
    water=mix(water,{.84f,.413f,.34f},smooth((sky-.58f)*4.f));
    float nl=glow(sx+hx,.128f+dy*.13f);
    water=water+gold*(nl*sky*.42f);
    float spark=smooth((.57f-nz*1.6f-abs(sx+hx)*4.f)*3.1f)*glow(sx+hx,.026f+dy*.093f);
    water=water+RGB{1,.675f,.34f}*(spark*.86f);
    return mix(water,horizon,.4f*glow(dy,.028f));
}
int main(int argc,char**argv) {
    if(argc!=4)return 2;
#ifdef _WIN32
    _setmode(_fileno(stdout),_O_BINARY);
#endif
    const int w=atoi(argv[1]),h=w*5/8,frames=atoi(argv[2]),scene=atoi(argv[3]);
    vector<unsigned char> data(w*h*3);
    for(int f=0;f<frames;f++) {
        float t=6.28318530718f*f/frames;
        #pragma omp parallel for num_threads(10)
        for(int i=0;i<h;i++) for(int j=0;j<w;j++) {
            const float x=float(j)/w,y=float(i)/h;
            RGB c;
            if(scene==0) {
                // Sample the high-contrast refracting edges at four subpixels.
                const float e=.25f/h;
                c=(glass(x-e,y-e,t)+glass(x+e,y-e,t)+glass(x-e,y+e,t)+glass(x+e,y+e,t))*.25f;
            } else c=sea(x,y,t);
            int off=(i*w+j)*3;
            int k=0;
            for(float val:{c.r,c.g,c.b}) data[off+k++]=(unsigned char)(sat(val)*255+.5f);
        }
        if(fwrite(data.data(),1,data.size(),stdout)!=data.size())return 1;
    }
}

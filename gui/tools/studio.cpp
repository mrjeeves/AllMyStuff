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
// Ebb. The sky is a single exposure. Keep the waterline at the exact
// midpoint so the player can composite the moving half over the still.
constexpr float sunX=.042f;
float fbm(float u,float v,int octaves) {
    float sum=0,amp=.54f;
    for(int i=0;i<octaves;i++) {
        sum+=amp*(noise(u,v)-.5f);
        float x=1.91f*u+.72f*v;
        v=1.91f*v-.72f*u+7.6f;
        u=x+4.5f;
        amp*=.53f;
    }
    return sum;
}
float ridge(float x,int layer) {
    float u=x+layer*3.17f;
    float valley=smooth(abs(x-sunX+.075f*sin(layer*4.f))*2.25f);
    float h=.041f+.185f*valley+(.055f+.25f*valley)*fbm(u*4.5f,layer+2.f,8);
    return h*(1-layer*.184f)-layer*.006f;
}
RGB sky(float x,float h,float pixel) {
    float u=x-sunX;
    float sun=hypot(u,h-.104f);
    RGB c=mix({1.f,.50f,.27f},{.65f,.27f,.43f},smooth((h-.04f)*4.2f));
    c=mix(c,{.061f,.052f,.202f},smooth((h-.15f)*2.75f));
    c=c+RGB{.80f,.37f,.125f}*(.78f*glow(sun,.163f)+.4f*glow(sun,.34f));
    // Wind-sheared cloud layers catch the last light along their lower edges.
    float v=h-.092f*u*u+.035f*fbm(3*x,4*h,4);
    float haze=fbm(2.2f*x,13*v,7);
    float streaks=fbm(5*x+6,48*v+4*haze,6);
    float clouds=smooth((haze+.53f*streaks+.035f)*3.5f)*smooth((h-.09f)*7);
    RGB shade=mix({.93f,.33f,.27f},{.09f,.065f,.24f},smooth((h-.125f)*4));
    c=mix(c,shade,clouds*.74f);
    c=c+RGB{1,.44f,.18f}*(smooth((streaks-.035f)*3)*(.12f+.29f*glow(h-.21f,.065f)));
    c=c+RGB{.28f,.225f,.18f}*(glow(sun,.054f)+.48f*glow(sun,.095f));
    c=mix(c,{1,1,.93f},smooth(.5f+(.044f-sun)/pixel));
    // Overlapping headlands, with atmospheric scattering in the valleys.
    for(int layer=0;layer<5;layer++) {
        float summit=ridge(x,layer);
        if(h>summit+pixel) continue;
        float depth=summit-h;
        float backlight=glow(u,.16f+.07f*layer);
        float mist=glow(h,.066f);
        RGB rock=mix({.73f,.315f,.405f},{.046f,.039f,.135f},smooth(layer*.225f+.05f));
        float angle=sin(9*x+layer*5.f);
        float gullies=x+.45f*h*angle+.038f*fbm(11*x,12*h+layer,4);
        float fluting=fbm(34*gullies,10*h+layer,5);
        rock=rock+RGB{.19f,.095f,.14f}*(fluting*sat(depth*100)*(.8f-layer*.11f));
        rock=rock+RGB{1,.42f,.22f}*(backlight*(.39f-layer*.081f)+mist*(.18f-layer*.042f));
        rock=rock+RGB{.92f,.42f,.25f}*(glow(depth,.002f)*(.08f-.017f*layer));
        c=mix(c,rock,smooth(.5f+depth/pixel));
    }
    return c;
}
RGB water(float x,float d,float t) {
    // A finite perspective scale avoids subpixel waves at the horizon.
    // Each octave travels by a whole number of periods in eight seconds.
    float u=x-sunX;
    float z=1.f+3.8f*d;
    float a=23*x/z,b=11*log(z)+d*6;
    float slope=0,side=0,amp=.63f;
    for(int i=0;i<5;i++) {
        float bend=fbm(a*.7f,b*.34f,3);
        float phase=6.2831853f*(b+1.03f*bend)+t*(1+i/2);
        float crest=sin(phase+.64f*sin(a*1.8f+t))*(.37f+noise(a,b*.53f));
        // Fade high frequencies in the distance before downsampling.
        float detail=smooth((1.22f*z-i*.35f)*1.25f);
        slope+=amp*crest*detail;
        side+=amp*(bend+.045f*crest)*detail;
        amp*=.67f;
        b*=1.52f;
        a=a*1.93f+14;
    }
    float shift=u+side*(.085f+.57f*d);
    float gleam=glow(shift,.085f+.11f*d);
    float light=sat(.48f+.6f*slope);
    RGB c=mix({.55f,.218f,.31f},{.038f,.031f,.124f},smooth(sqrt(d)));
    c=mix(c,{.06f,.052f,.165f},(.67f-.25f*d)*(1-light));
    c=c+RGB{.49f,.24f,.32f}*(light*(.53f-.38f*d));
    c=c+RGB{1,.43f,.13f}*(gleam*(.54f+.67f*light)*(1-.7f*d));
    float glint=glow(shift,.028f+.048f*d);
    float spark=smooth((light+glint*.67f-.83f)*3.8f);
    c=c+RGB{1,.76f,.41f}*((spark*1.04f+.1f)*glint);
    return c;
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
            } else if(y<.5f) {
                if(f) continue; // Keep the full-resolution sky from frame zero.
                const float e=.25f/h, u=x*1.6f-.8f, v=.5f-y;
                c=(sky(u-e,v-e,2*e)+sky(u+e,v-e,2*e)+sky(u-e,v+e,2*e)+sky(u+e,v+e,2*e))*.25f;
            } else {
                c=water(x*1.6f-.8f,2*y-1,t);
            }
            int off=(i*w+j)*3;
            int k=0;
            for(float val:{c.r,c.g,c.b}) data[off+k++]=(unsigned char)(sat(val)*255+.5f);
        }
        if(fwrite(data.data(),1,data.size(),stdout)!=data.size())return 1;
    }
}

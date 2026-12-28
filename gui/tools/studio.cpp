// Offline color studies. A moving optical surface lit by long studio lights
// and a wind-driven sea. Outputs raw RGB frames, with no runtime dependencies.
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
// Beacon. Project the fixed, linear-light surroundings onto the water.
// The renderer reads the RGB24 environment once on stdin.
namespace beacon {
constexpr int W=1586,H=992;
constexpr float waterline=724.f, focal=1168.f, pi=3.14159265f;
float bell(float x){return 1.f/(1.f+x*x);}
using Map=vector<RGB>;
Map env[8];
RGB look(const Map& m,float x,float y){
    x=clamp(x,.001f,W-1.01f); y=clamp(y,.001f,H-1.01f);
    int a=x,b=y,i=b*W+a;
    return mix(mix(m[i],m[i+1],x-a),mix(m[i+W],m[i+W+1],x-a),y-b);
}
void blur(Map& out,const Map& in,int radius,bool vertical){
    int c=vertical?W:H,n=vertical?H:W,step=vertical?W:1;
    out.resize(in.size());
    #pragma omp parallel for num_threads(8)
    for(int i=0;i<c;++i){
        int off=vertical?i:i*W;
        auto pick=[&](int j){return in[off+clamp(j,0,n-1)*step];};
        RGB s={};
        for(int j=-radius;j<=radius;++j)s=s+pick(j);
        for(int j=0;j<n;++j){
            out[off+j*step]=s*(1.f/(radius*2+1));
            s=s+pick(j+radius+1)+pick(j-radius)*-1;
        }
    }
}
void prepare(){
    auto& sky=env[0];
    vector<unsigned char> bytes(W*H*3);
    if(fread(bytes.data(),1,bytes.size(),stdin)!=bytes.size())exit(3);
    sky.resize(W*H);
    for(int i=0;i<W*H;++i)sky[i]={sq(bytes[3*i]/255.f),sq(bytes[3*i+1]/255.f),sq(bytes[3*i+2]/255.f)};
    Map tmp;
    for(int l=1;l<8;l++){
        const int r=1<<(l-1);
        blur(tmp,env[l-1],r,false);
        blur(env[l],tmp,r*2,true);
    }
}
struct Swell {float dx,dz,amplitude,harmonic,seed;};
Swell waves[12];
void initWaves(){
    int i=0;
    auto add=[&](float angle,float n,float slope,float phase){
        float k=.82f*n*n;
        waves[i++]={sin(angle)*k,cos(angle)*k,slope/k,n,phase};
    };
    add(.33f,1,.008f,2.2f);add(-.56f,1,.005f,-.8f);
    add(-.28f,2,.0062f,.5f);add(.66f,2,.0042f,4.2f);
    add(.085f,3,.0056f,1.45f);add(-.97f,3,.003f,2.7f);
    add(-.24f,4,.003f,4.7f);add(.51f,4,.0024f,1.8f);
    add(.16f,5,.0023f,-.3f);add(-.64f,5,.0018f,3.6f);
    add(-.08f,6,.0012f,.9f);add(.38f,7,.0009f,2.1f);
}
RGB water(float px,float py,float time,float pitch){
    float d=py/(W*.21875f), vx=(px-W*.5f)/focal, vy=py/focal;
    constexpr float camera=1.7f;
    float z=camera/(vy+.0001f),nx=0,nz=0;
    // Solve the view ray against the wave heights, then evaluate
    // the analytic normal. Filter waves smaller than the pixel footprint.
    float footprint=pitch*z/(py+1);
    for(int j=0;j<2;++j){
        float y=0;
        for(auto w:waves){
            float k=w.dx*vx+w.dz;
            float atten=bell(footprint*k*.65f);
            float a=w.amplitude*atten;
            float phase=k*z+w.seed-time*w.harmonic;
            if(j==0)y+=sin(phase)*a;
            else{
                float slope=cos(phase)*a;
                nx-=slope*w.dx; nz-=slope*w.dz;
            }
        }
        if(j==0)z=(camera-y)/(vy+.0001f);
    }
    float fade=.06f+.94f*smooth(d*3.6f);
    nx*=fade;nz*=fade;
    float coeff=2*(vy-vx*nx-nz)/(1+nx*nx+nz*nz);
    float rx=(vx+coeff*nx)/(1+coeff*nz);
    float ry=(coeff-vy)/(1+coeff*nz);
    float x=rx*focal+W*.5f, y=waterline-ry*focal;
    float lod=1.45f+2.45f*smooth(d*3.5f)+.43f*d;
    int l=lod;
    RGB radiance=mix(look(env[l],x,y),look(env[l+1],x,y),lod-l);
    float cosine=.5f*coeff/sqrt(1+vx*vx+vy*vy);
    float fresnel=.023f+.977f*pow(sat(1-cosine),5.f);
    RGB ocean=mix({.008f,.025f,.039f},{.0038f,.009f,.019f},smooth(d));
    RGB color=radiance*fresnel+ocean*(1-fresnel);
    // Broad specular lobes for the two light sources under the unresolved
    // portion of the slope distribution. No per-pixel temporal noise.
    float slope=clamp((ry-vy)*16.f,-1.f,1.f);
    float sun=bell((x-648)/(23+56*d+7*slope))*bell((py-40)/(135+23*slope));
    float lantern=bell((x-948)/(10+45*d+7*slope))*bell((py-185)/(74+19*slope));
    float warmth=smooth(d*14.f)*(.91f+.09f*slope);
    color=color+RGB{.48f,.17f,.034f}*(sun*warmth)+RGB{.21f,.085f,.012f}*(lantern*warmth);
    return color;
}
int render(int width,int frames){
    const int height=5*width/8;
    float pitch=float(W)/width;
    vector<unsigned char> data(width*height*3);
    prepare();initWaves();
    for(int frame=0;frame<frames;++frame){
        float t=2*pi*frame/frames;
        #pragma omp parallel for num_threads(10)
        for(int i=frame?height*13/20:0;i<height;++i)for(int j=0;j<width;++j){
            float px=(j+.5f)*pitch,py=(i+.5f-height*13/20)*pitch;
            RGB c;
            if(py<0) c=look(env[0],px,waterline+py);
            else c=water(px,py,t,pitch);
            int o=3*(i*width+j);
            for(float channel:{c.r,c.g,c.b})data[o++]=static_cast<unsigned char>(255.f*sqrt(sat(channel))+.5f);
        }
        if(fwrite(data.data(),1,data.size(),stdout)!=data.size())return 2;
    }
    return 0;
}
} // namespace beacon
int main(int argc,char**argv) {
    if(argc!=4)return 2;
#ifdef _WIN32
    _setmode(_fileno(stdout),_O_BINARY);
    _setmode(_fileno(stdin),_O_BINARY);
#endif
    const int w=atoi(argv[1]),h=w*5/8,frames=atoi(argv[2]),scene=atoi(argv[3]);
    if(w<=0 || frames<=0)return 2;
    if(scene==1)return beacon::render(w,frames);
    vector<unsigned char> data(w*h*3);
    for(int f=0;f<frames;f++) {
        float t=6.28318530718f*f/frames;
        #pragma omp parallel for num_threads(10)
        for(int i=0;i<h;i++) for(int j=0;j<w;j++) {
            const float x=float(j)/w,y=float(i)/h;
            // Sample the high-contrast refracting edges at four subpixels.
            const float e=.25f/h;
            RGB c=(glass(x-e,y-e,t)+glass(x+e,y-e,t)+glass(x-e,y+e,t)+glass(x+e,y+e,t))*.25f;
            int off=(i*w+j)*3;
            int k=0;
            for(float val:{c.r,c.g,c.b}) data[off+k++]=(unsigned char)(sat(val)*255+.5f);
        }
        if(fwrite(data.data(),1,data.size(),stdout)!=data.size())return 1;
    }
}

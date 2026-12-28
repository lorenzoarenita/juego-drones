/** Ruidos repetibles sin costura: `per` es el número de celdas por baldosa. */
export const NOISE_GLSL = /* glsl */ `
uvec3 pcg3(uvec3 v){
  v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v;
}
vec3 h3(ivec3 p){ return vec3(pcg3(uvec3(p)))*(1./4294967295.); }
int wrapi(int a,int m){ return ((a%m)+m)%m; }
float gn(vec2 p,ivec2 per,int s){
  ivec2 i=ivec2(floor(p)); vec2 f=fract(p); vec2 u=f*f*f*(f*(f*6.-15.)+10.);
  float v[4];
  for(int k=0;k<4;k++){
    ivec2 o=ivec2(k&1,k>>1);
    float a=h3(ivec3(wrapi(i.x+o.x,per.x),wrapi(i.y+o.y,per.y),s)).x*6.2831853;
    v[k]=dot(vec2(cos(a),sin(a)),f-vec2(o));
  }
  return mix(mix(v[0],v[1],u.x),mix(v[2],v[3],u.x),u.y)*1.5;
}
float F(vec2 u,int per,int oct,int s){
  float a=1.,sum=0.,nrm=0.;
  for(int i=0;i<oct;i++){ sum+=a*gn(u*float(per),ivec2(per),s+i*37); nrm+=a; a*=.52; per*=2; }
  return sum/nrm;
}
float Rg(vec2 u,int per,int oct,int s){
  float a=.5,sum=0.,nrm=0.,w=1.;
  for(int i=0;i<oct;i++){
    float n=1.-min(1.,abs(gn(u*float(per),ivec2(per),s+i*41))); n*=n*w; w=clamp(n*1.8,0.,1.);
    sum+=n*a; nrm+=a; a*=.5; per*=2;
  }
  return sum/nrm;
}
vec3 W(vec2 u,int per,int s){
  vec2 p=u*float(per); ivec2 i=ivec2(floor(p)); vec2 f=fract(p); float a=9.,b=9.,id=0.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec3 r=h3(ivec3(wrapi(i.x+x,per),wrapi(i.y+y,per),s));
    float d=length(vec2(x,y)+.1+.8*r.xy-f);
    if(d<a){ b=a; a=d; id=r.z; } else if(d<b) b=d;
  }
  return vec3(a,b,id);
}
float gn3(vec3 p,int per,int s){
  ivec3 i=ivec3(floor(p)); vec3 f=fract(p); vec3 u=f*f*f*(f*(f*6.-15.)+10.);
  float r=0.;
  for(int k=0;k<8;k++){
    ivec3 o=ivec3(k&1,(k>>1)&1,k>>2);
    ivec3 c=ivec3(wrapi(i.x+o.x,per),wrapi(i.y+o.y,per),wrapi(i.z+o.z,per));
    vec3 g=normalize(h3(c+ivec3(s*131,s*17,s*61))*2.-1.+1e-4);
    vec3 w=mix(1.-u,u,vec3(o));
    r+=dot(g,f-vec3(o))*w.x*w.y*w.z;
  }
  return r*1.5;
}
float W3(vec3 p,int per,int s){
  ivec3 i=ivec3(floor(p)); vec3 f=fract(p); float a=9.;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    ivec3 c=ivec3(wrapi(i.x+x,per),wrapi(i.y+y,per),wrapi(i.z+z,per));
    vec3 d=vec3(x,y,z)+h3(c+ivec3(s*131,s*17,s*61))-f; a=min(a,dot(d,d));
  }
  return sqrt(a);
}
`;

/** Todo lo que necesita una superficie: luz, sombras, cielo, texturas y luces de explosiones. */
export const PBR_GLSL = /* glsl */ `
precision highp sampler2DShadow; precision highp sampler2DArray; precision highp sampler3D;
#define PI 3.14159265
uniform float uTime,uFrame,uIndoor,uWet; uniform vec2 uRes,uTan,uClip,uCloudOffset;
uniform vec3 uCam,uCamDelta,uSunDir,uMoonDir,uKeyDir; uniform mat3 uCamRot; uniform mat4 uCurVP,uPrevVP;
uniform vec3 uSunColor,uKeyColor,uIndoorColor,uHaze;
uniform sampler2D uSkyEnv,uIrradiance,uWorldHeight,uWorldShadow;
uniform sampler2DShadow uShadowMap; uniform mat4 uShadowMat[4]; uniform vec4 uShadowTexel,uShadowWidth,uShadowRange; uniform int uShadowTaps;
uniform vec4 uWorldRect,uCloud,uWind,uFog,uFlash; uniform sampler3D uNoise3D;
uniform sampler2DArray uTexA,uTexB;
uniform vec4 uLightPos[12]; uniform vec3 uLightCol[12]; uniform int uLightCount;

float lumi(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p+5.588238*mod(uFrame,64.),vec2(.06711056,.00583715)))); }
vec4 n3(vec3 p){ return textureLod(uNoise3D,p,0.); }

vec2 skyUv(vec3 d){
  float s=asin(clamp(d.y,-1.,1.))/(PI*.5);
  return vec2(atan(d.z,d.x)/(2.*PI)+.5,.5+.5*sign(s)*sqrt(abs(s)));
}
/** Focos alargados de taller, para que el metal tenga algo que reflejar bajo techo. */
vec3 studio(vec3 d,float r){
  float soft=.03+.5*r; vec3 c=vec3(.05+.05*max(d.y,0.));
  if(d.y>0.){
    vec2 q=d.xz/max(d.y,.05);
    for(int i=-1;i<=1;i++){
      float x=smoothstep(.16+soft,.16-soft*.4,abs(q.x-float(i)*1.5)); float z=smoothstep(2.6+soft*2.,2.6-soft,abs(q.y));
      c+=x*z*2.6/(1.+r*4.);
    }
  }
  float side=smoothstep(.12+soft,.0,abs(d.y-.12))*smoothstep(.55,.9,abs(d.x));
  return c*uIndoorColor+side*vec3(.25,.7,.75)*.9/(1.+r*3.);
}
vec3 skyEnv(vec3 d,float r){
  vec3 o=textureLod(uSkyEnv,skyUv(d),r*(1.7-.7*r)*5.5).rgb;
  return uIndoor>0.?mix(o,studio(d,r),uIndoor):o;
}
vec3 irradiance(vec3 n){
  vec3 o=textureLod(uIrradiance,skyUv(n),0.).rgb;
  return uIndoor>0.?mix(o,uIndoorColor*mix(.05,.32,n.y*.5+.5),uIndoor):o;
}

vec2 worldUv(vec2 xz){ return (xz-uWorldRect.xy)*uWorldRect.zw; }
float groundAt(vec2 xz){ return textureLod(uWorldHeight,worldUv(xz),0.).r; }

float cloudCover(vec2 xz){
  vec2 p=xz-uCloudOffset;
  float n=n3(vec3(p/11000.,.37)).a*.6+n3(vec3(p/3700.+.31,.71)).r*.4;
  float th=mix(.86,.12,uCloud.z);
  return smoothstep(th,th+.26,n);
}
float cloudShadow(vec3 p){
  if(uIndoor>.5) return 1.;
  float mid=mix(uCloud.x,uCloud.y,.35);
  if(p.y>uCloud.y) return 1.;
  float c=cloudCover(p.xz+uKeyDir.xz/max(uKeyDir.y,.1)*max(mid-p.y,0.));
  return mix(exp(-c*uCloud.w*2.6),1.,smoothstep(uCloud.x,uCloud.y,p.y));
}

vec2 atlasUv(vec2 p,int c){ return (clamp(p,.003,.997)+vec2(float(c&1),float(c>>1)))*.5; }
int cascadeOf(vec3 wp){
  for(int c=0;c<4;c++){
    vec3 s=(uShadowMat[c]*vec4(wp,1.)).xyz;
    if(all(lessThan(abs(s.xy-.5),vec2(.485)))&&s.z>0.&&s.z<1.) return c;
  }
  return -1;
}
/** Sombra de montañas lejanas: 1 si el punto asoma por encima. */
float farShadow(vec3 wp,float bias){
  vec2 u=worldUv(wp.xz);
  if(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.)))) return 1.;
  float s=textureLod(uWorldShadow,u,0.).r;
  return smoothstep(-8.,12.,wp.y-s+bias);
}
float keyShadowFast(vec3 wp){
  int c=cascadeOf(wp); float far=farShadow(wp,c<0?0.:20.);
  if(c<0) return far;
  vec3 s=(uShadowMat[c]*vec4(wp,1.)).xyz;
  return far*textureLod(uShadowMap,vec3(atlasUv(s.xy,c),s.z),0.);
}
float keyShadow(vec3 wp,vec3 n){
  int c=cascadeOf(wp); float far=farShadow(wp,c<0?0.:22.);
  float cloud=cloudShadow(wp);
  float base=far*cloud;
  if(c<0||base<=0.) return base;
  vec3 s=(uShadowMat[c]*vec4(wp+n*uShadowTexel[c]*2.,1.)).xyz;
  float rad=max(1.6*uShadowTexel[c],.07)/uShadowWidth[c], bias=.7*uShadowTexel[c]/uShadowRange[c];
  float a=ign(gl_FragCoord.xy)*6.2831853,sum=0.;
  // Se empieza por el borde del disco: si las 4 coinciden, no hay penumbra.
  for(int k=0;k<uShadowTaps;k++){
    int i=uShadowTaps-1-k;
    float r=sqrt((float(i)+.5)/float(uShadowTaps)),t=a+float(i)*2.399963;
    sum+=textureLod(uShadowMap,vec3(atlasUv(s.xy+vec2(cos(t),sin(t))*r*rad,c),s.z-bias),0.);
    if(k==3&&(sum<.001||sum>3.999)) return sum*.25*base;
  }
  return sum/float(uShadowTaps)*base;
}

struct Tex{ vec3 c; float h; vec2 n; float r; float m; };
Tex texLayer(vec2 uv,float layer){
  vec4 a=texture(uTexA,vec3(uv,layer)),b=texture(uTexB,vec3(uv,layer));
  return Tex(a.rgb*a.rgb,a.a,b.xy*2.-1.,b.z,b.w);
}
Tex texLayerG(vec2 uv,vec2 gx,vec2 gy,float layer){
  vec4 a=textureGrad(uTexA,vec3(uv,layer),gx,gy),b=textureGrad(uTexB,vec3(uv,layer),gx,gy);
  return Tex(a.rgb*a.rgb,a.a,b.xy*2.-1.,b.z,b.w);
}
Tex mixTex(Tex a,Tex b,float t){ return Tex(mix(a.c,b.c,t),mix(a.h,b.h,t),mix(a.n,b.n,t),mix(a.r,b.r,t),mix(a.m,b.m,t)); }
float cavity(float h){ return mix(.42,1.,smoothstep(.02,.6,h)); }
/** Proyección por tres ejes: no necesita coordenadas de textura y no estira en las paredes. */
Tex triplanarG(vec3 p,vec3 px,vec3 py,vec3 n,float layer,float bump,out vec3 wn){
  vec3 w=pow(abs(n),vec3(6.)); w/=w.x+w.y+w.z;
  // Restar el umbral, en vez de cortar, evita un escalón visible.
  w=max(w-.01,0.); w/=w.x+w.y+w.z;
  Tex o=Tex(vec3(0.),0.,vec2(0.),0.,0.); vec3 m=vec3(0.);
  if(w.x>0.){ Tex t=texLayerG(p.zy,px.zy,py.zy,layer); o.c+=t.c*w.x; o.h+=t.h*w.x; o.r+=t.r*w.x; o.m+=t.m*w.x; m+=vec3(n.x,t.n.y*bump+n.y,t.n.x*bump+n.z)*w.x; }
  if(w.y>0.){ Tex t=texLayerG(p.xz,px.xz,py.xz,layer); o.c+=t.c*w.y; o.h+=t.h*w.y; o.r+=t.r*w.y; o.m+=t.m*w.y; m+=vec3(t.n.x*bump+n.x,n.y,t.n.y*bump+n.z)*w.y; }
  if(w.z>0.){ Tex t=texLayerG(p.xy,px.xy,py.xy,layer); o.c+=t.c*w.z; o.h+=t.h*w.z; o.r+=t.r*w.z; o.m+=t.m*w.z; m+=vec3(t.n.x*bump+n.x,t.n.y*bump+n.y,n.z)*w.z; }
  wn=normalize(m); return o;
}
Tex triplanar(vec3 p,vec3 n,float layer,float bump,out vec3 wn){
  return triplanarG(p,dFdx(p),dFdy(p),n,layer,bump,wn);
}

struct Surf{ vec3 pos; vec3 n; vec3 ng; vec3 v; vec3 albedo; float rough; float metal; float ao; vec3 glow; float sss; };
vec3 ggx(vec3 n,vec3 v,vec3 l,float a,vec3 f0){
  vec3 h=normalize(v+l); float nh=max(dot(n,h),0.),nl=max(dot(n,l),1e-4),nv=max(dot(n,v),1e-3),vh=max(dot(v,h),0.);
  float a2=a*a,d=nh*nh*(a2-1.)+1.; float D=a2/(PI*d*d);
  float V=.5/(nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  return D*V*(f0+(1.-f0)*pow(1.-vh,5.));
}
vec3 envBrdf(vec3 f0,float r,float nv){
  vec4 q=r*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
  float a=min(q.x*q.x,exp2(-9.28*nv))*q.x+q.y; vec2 ab=vec2(-1.04,1.04)*a+q.zw;
  return f0*ab.x+ab.y;
}
vec3 pointLights(Surf s,vec3 dif,vec3 f0,float a){
  vec3 o=vec3(0.);
  for(int i=0;i<uLightCount;i++){
    vec3 L=uLightPos[i].xyz-s.pos; float d2=dot(L,L),r=uLightPos[i].w; if(d2>r*r) continue;
    L*=inversesqrt(d2); float w=1.-pow(d2/(r*r),2.); w*=w/(d2+1.);
    float nl=dot(s.n,L); vec3 e=uLightCol[i]*w;
    o+=e*(dif/PI*(max(nl,0.)+s.sss*max(-nl,0.)*.5)+max(nl,0.)*ggx(s.n,s.v,L,max(a,.02),f0));
  }
  return o;
}
vec3 shade(Surf s){
  vec3 f0=mix(vec3(.04),s.albedo,s.metal),dif=s.albedo*(1.-s.metal);
  float nv=clamp(abs(dot(s.n,s.v)),1e-3,1.),a=max(s.rough*s.rough,.002),nl=dot(s.n,uKeyDir);
  vec3 o=s.glow;
  if(uIndoor<1.&&(nl>0.||s.sss>0.)){
    float sh=keyShadow(s.pos,s.ng);
    vec3 e=uKeyColor*sh*(1.-uIndoor);
    o+=e*dif*(max(nl,0.)/PI+s.sss*(pow(max(dot(-s.v,uKeyDir),0.),4.)*.3+max(-nl,0.)*.16));
    if(nl>0.) o+=min(e*nl*ggx(s.n,s.v,uKeyDir,a,f0),vec3(400.));
  }
  o+=pointLights(s,dif,f0,a);
  o+=irradiance(s.n)*dif*s.ao;
  vec3 R=reflect(-s.v,s.n); float hz=clamp(1.+1.3*dot(R,s.ng),0.,1.);
  float so=clamp(pow(nv+s.ao,exp2(-16.*a-1.))-1.+s.ao,0.,1.);
  o+=skyEnv(R,s.rough)*envBrdf(f0,s.rough,nv)*so*hz*hz;
  if(uFlash.w>0.) o+=dif*vec3(.7,.8,1.)*uFlash.w*max(s.n.y*.6+.4,0.)*exp(-distance(s.pos,uFlash.xyz)/2600.);
  return o;
}
`;

/** Bruma entre la cámara y un punto. */
export const ATMOSPHERE_GLSL = /* glsl */ `
float layerDensity(float a,float b,float H){
  float d=(b-a)/H; return abs(d)<1e-3?exp(-a/H):(exp(-a/H)-exp(-b/H))/d;
}
vec3 airT(vec3 wp){
  float L=distance(wp,uCam),y0=max(uCam.y,0.),y1=max(wp.y,0.);
  vec3 ray=vec3(5.8,13.5,33.1)*1e-6*1.6*layerDensity(y0,y1,8000.);
  float mie=(1.1e-5+uFog.w*1.1e-4)*layerDensity(y0,y1,900.)+uFog.x*layerDensity(y0,y1,uFog.y);
  return exp(-(ray+mie)*L);
}
vec3 airColor(vec3 dir){
  vec3 d=normalize(vec3(dir.x,max(dir.y,0.)+.035,dir.z));
  vec3 c=textureLod(uSkyEnv,skyUv(d),2.5).rgb;
  return mix(c,lumi(c)*uHaze*1.35,.25+.45*clamp(uFog.w,0.,1.));
}
vec3 aerial(vec3 col,vec3 wp){
  if(uIndoor>.5) return col;
  vec3 T=airT(wp); return col*T+airColor(normalize(wp-uCam))*(1.-T);
}
`;

/** Profundidad ya dibujada: solo para pasos posteriores al mundo y al agua. */
export const DEPTH_GLSL = /* glsl */ `
uniform highp sampler2D uDepth;
float linZ(float d){ return uClip.x*uClip.y/(uClip.y-d*(uClip.y-uClip.x)); }
float viewZ(vec2 uv){ return linZ(textureLod(uDepth,uv,0.).r); }
vec3 viewRay(vec2 uv){ return vec3((uv*2.-1.)*uTan,-1.); }
/** Desvanece un efecto donde toca una superficie, y lo oculta detrás de ella. */
float softDepth(float z,float width){ return clamp((viewZ(gl_FragCoord.xy/uRes)-z)/width,0.,1.); }
`;

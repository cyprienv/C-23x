import * as THREE from 'three';
// C-23x · jeu en Three.js. Les fichiers du jeu sont dans assets/ (modèles, sons, images).
const loadBin=u=>fetch(u).then(r=>{if(!r.ok)throw new Error('Fichier introuvable : '+u);return r.arrayBuffer()});
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {computeBoundsTree,acceleratedRaycast} from 'three-mesh-bvh';
THREE.BufferGeometry.prototype.computeBoundsTree=computeBoundsTree;
{
const canvas=document.getElementById('stage');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled=true;
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x02030a);
const pmrem=new THREE.PMREMGenerator(renderer);
scene.environment=pmrem.fromScene(new RoomEnvironment(),0.04).texture;
scene.environmentIntensity=0.7;

const camera=new THREE.PerspectiveCamera(38,1,0.1,100);
camera.position.set(6,4.5,5);
// caméra à la 3e personne : elle se place derrière C-23x et le suit ; glisser pour regarder autour (elle revient ensuite derrière lui), molette pour la distance
const CAM={yaw:0,off:0,pitch:0.26,dist:6.5,down:null,idle:9,tgt:new THREE.Vector3()};
// plus de contrôle de la caméra à la souris : elle suit C-23x ; Maj la replace derrière lui, molette pour la distance
const mouseLocked=()=>false;let clickOnRobot=false;
canvas.addEventListener('wheel',e=>{e.preventDefault();CAM.dist=THREE.MathUtils.clamp(CAM.dist*(1+e.deltaY*0.001),3.5,14)},{passive:false});
// zone d'effacement : le décor est masqué autour de la caméra et sur la ligne de vue jusqu'à C-23x, pour qu'il reste toujours visible
const CUT={t:{value:new THREE.Vector3()},r:{value:5.5},w:{value:2.4}};
function cutMaterial(m){if(!m||m.userData.cut)return;m.userData.cut=true;m.transparent=true;
  m.onBeforeCompile=sh=>{
    sh.uniforms.uCutT=CUT.t;sh.uniforms.uCutR=CUT.r;sh.uniforms.uCutW=CUT.w;
    sh.vertexShader=sh.vertexShader.replace('void main() {','varying vec3 vCutP;\nvoid main() {').replace('#include <begin_vertex>','#include <begin_vertex>\nvCutP=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader=sh.fragmentShader.replace('void main() {',`varying vec3 vCutP;uniform vec3 uCutT;uniform float uCutR,uCutW;
void main() {
  vec3 ab=uCutT-cameraPosition;float t=clamp(dot(vCutP-cameraPosition,ab)/dot(ab,ab),0.,1.);
  float d1=distance(vCutP,cameraPosition)-uCutR, d2=t<0.85?distance(vCutP,cameraPosition+ab*t)-uCutW*(0.6+0.4*t):1e3;
  float cutA=vCutP.y>0.12?smoothstep(-0.6,1.6,min(d1,d2)):1.;  // le décor s'estompe en douceur près de la caméra ; le sol reste
  if(cutA<0.03)discard;`).replace('#include <dithering_fragment>','#include <dithering_fragment>\n  gl_FragColor.a*=cutA;');
  };m.needsUpdate=true}

const key=new THREE.DirectionalLight(0xffffff,2.2);
key.position.set(-4,7,-5);key.castShadow=true;key.shadow.mapSize.set(2048,2048);
key.shadow.bias=-0.0004;key.shadow.normalBias=0.03;  // supprime les rayures (acné d'ombre) sur la carrosserie
Object.assign(key.shadow.camera,{left:-8,right:8,top:8,bottom:-8});
scene.add(key);
scene.add(new THREE.HemisphereLight(0xcfe3ff,0x202226,0.5));

// mission : point d'arrivée dans un coin du plateau
let MT={x:-4.2,z:4.7},MYAW=Math.PI/2;
// sol
// fond spatial : ta photo d'étoiles plaquée sur une grande sphère autour de la scène (répétée en miroir pour cacher les raccords)
new THREE.TextureLoader().load('assets/images/stars.jpg',t=>{t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.MirroredRepeatWrapping;t.repeat.set(4,2);
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(170,64,32),new THREE.MeshBasicMaterial({map:t,side:THREE.BackSide,depthWrite:false,fog:false})))});
// fond spatial : un champ d'étoiles tout autour, quelques-unes teintées, plus une bande laiteuse
{const N=1200,pos=new Float32Array(N*3),col=new Float32Array(N*3),c=new THREE.Color();
 for(let i=0;i<N;i++){const u=Math.random()*2-1,t=Math.random()*Math.PI*2,band=false;
   let x=Math.sqrt(1-u*u)*Math.cos(t),y=band?(Math.random()-0.5)*0.25:u,z=Math.sqrt(1-u*u)*Math.sin(t);const l=Math.hypot(x,y,z);
   pos.set([x/l*150,y/l*150,z/l*150],i*3);
   c.setHSL(Math.random()<0.2?0.6:Math.random()<0.1?0.08:0,0.6,0.55+Math.random()*0.45);col.set([c.r,c.g,c.b],i*3)}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('color',new THREE.BufferAttribute(col,3));
 scene.add(new THREE.Points(g,new THREE.PointsMaterial({size:1.6,sizeAttenuation:false,vertexColors:true,depthWrite:false,fog:false})))}
// décor : la passerelle, chargée à part ; elle sert aussi de carte des zones où il peut rouler
const PORTW=new THREE.Vector3(1e4,0,0),PORTS=[];let decor=null,DOORS=[],TERM=null,ARM={y:0.76,shY:2.15,elX:-Math.PI,at:2.485,r:1.6};
function portDef(p,n,name,extra={}){  // n : normale du mur ; il se place face à la prise, à la portée exacte du bras (bout enfoncé de 3 cm dans le trou)
  const fx=-n.x,fz=-n.z,yaw=Math.atan2(-fx,-fz);
  return Object.assign({p,yaw,name,get mt(){const F=ARM.r-0.03;return {x:p.x-F*fx,z:p.z-F*fz}}},extra)}
// plot de connexion : ton modèle « Prise_droid », orienté face à la passerelle ; renvoie le point de la face avant (là où entre le bras)
const SOCK={meshes:null,wait:[],s:0.17};
loadBin('assets/models/socket.glb').then(bin=>{
  new GLTFLoader().parse(bin,'',gl=>{const ms=[];gl.scene.traverse(o=>{if(o.isMesh){if(/Or/.test(o.material.name)){o.material.metalness=0.9;o.material.roughness=0.3}ms.push(o)}});SOCK.meshes=ms;SOCK.wait.forEach(f=>f());SOCK.wait=[]})});
function makeSocket(p,n){
  const g=new THREE.Group(),s=SOCK.s;g.position.copy(p);g.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),n);scene.add(g);
  const fill=()=>{for(const m of SOCK.meshes){const c=new THREE.Mesh(m.geometry,m.material);c.scale.setScalar(s);c.position.y=0.101*s;c.castShadow=c.receiveShadow=true;g.add(c)}};
  SOCK.meshes?fill():SOCK.wait.push(fill);
  return p.clone().addScaledVector(n,0.296*s)}
function wallHit(o,dir,far=6){const r=new THREE.Raycaster(o,dir,0,far);const h=r.intersectObject(decor,true).filter(q=>q.object.visible&&!DOORS.some(d=>d.o===q.object)).sort((a,b)=>a.distance-b.distance)[0];return h?h.point:null}
function nearestPort(){let b=null,bd=1e9;for(const P0 of PORTS){const d=Math.hypot(P0.p.x-S.x,P0.p.z-S.z);if(d<bd){bd=d;b=P0}}return b}const WALK={x0:-22,z0:-34,st:0.5,nx:89,nz:125,ok:null};  // couvre toute la passerelle
function cellOk(x,z){if(!WALK.ok)return Math.hypot(x,z)<7;const i=Math.round((x-WALK.x0)/WALK.st),j=Math.round((z-WALK.z0)/WALK.st);return i>=0&&j>=0&&i<WALK.nx&&j<WALK.nz&&WALK.ok[j*WALK.nx+i]}
function isFree(x,z,r=0.75){if(!cellOk(x,z))return false;for(let k=0;k<8;k++){const a=k*Math.PI/4;if(!cellOk(x+Math.cos(a)*r,z+Math.sin(a)*r))return false}return true}
// trajet vers la prise : recherche de chemin (A*) sur la grille des zones libres, pour contourner consoles et fosses
function findPath(x0,z0,x1,z1){
  const nx=WALK.nx,nz=WALK.nz,st=WALK.st,ix=x=>Math.round((x-WALK.x0)/st),iz=z=>Math.round((z-WALK.z0)/st);
  const ok=(i,j)=>i>=0&&j>=0&&i<nx&&j<nz&&isFree(WALK.x0+i*st,WALK.z0+j*st);
  const si=ix(x0),sj=iz(z0),ti=ix(x1),tj=iz(z1),N=nx*nz,g=new Float32Array(N).fill(1e9),from=new Int32Array(N).fill(-1),closed=new Uint8Array(N);
  // file de priorité (tas binaire) pour que le calcul reste instantané
  const H=[];const push=e=>{H.push(e);let k=H.length-1;while(k){const q=(k-1)>>1;if(H[q][0]<=H[k][0])break;[H[q],H[k]]=[H[k],H[q]];k=q}};
  const pop=()=>{const t=H[0],l=H.pop();if(H.length){H[0]=l;let k=0;for(;;){const a=2*k+1,b=a+1;let m=k;if(a<H.length&&H[a][0]<H[m][0])m=a;if(b<H.length&&H[b][0]<H[m][0])m=b;if(m===k)break;[H[m],H[k]]=[H[k],H[m]];k=m}}return t};
  push([0,si,sj]);g[sj*nx+si]=0;let found=false,guard=0;const open={get length(){return H.length},push};
  while(H.length&&guard++<30000){
    const [,i,j]=pop(),id=j*nx+i;if(closed[id])continue;closed[id]=1;
    if(Math.abs(i-ti)<=1&&Math.abs(j-tj)<=1){found=true;from[tj*nx+ti]=id;break}
    for(const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
      const a=i+di,b=j+dj,nid=b*nx+a;if(!ok(a,b)||closed[nid])continue;
      const ng=g[id]+Math.hypot(di,dj);if(ng<g[nid]){g[nid]=ng;from[nid]=id;open.push([ng+Math.hypot(ti-a,tj-b),a,b])}}
  }
  if(!found)return [{x:x1,z:z1}];
  const pts=[];let c=tj*nx+ti;while(c>=0&&c!==sj*nx+si){pts.push({x:WALK.x0+(c%nx)*st,z:WALK.z0+Math.floor(c/nx)*st});c=from[c]}
  pts.reverse();const out=pts.filter((_,k)=>k%3===2);out.push({x:x1,z:z1});return out;
}
function nearestFree(x,z){let best=null,bd=1e9;for(let j=0;j<WALK.nz;j++)for(let i=0;i<WALK.nx;i++){const px=WALK.x0+i*WALK.st,pz=WALK.z0+j*WALK.st,d=Math.hypot(px-x,pz-z);if(d<bd&&isFree(px,pz)){bd=d;best={x:px,z:pz}}}return best||{x,z}}
loadBin('assets/models/bridge.glb').then(bin=>{
  const ld=new GLTFLoader();ld.setMeshoptDecoder(MeshoptDecoder);
  ld.parse(bin,'',g=>{
    decor=g.scene;decor.scale.setScalar(2.5);decor.position.set(0,0,-8.25*2.5);
    decor.traverse(o=>{if(o.isMesh){o.renderOrder=-1;o.receiveShadow=true;(Array.isArray(o.material)?o.material:[o.material]).forEach(cutMaterial);o.castShadow=false;o.geometry.computeBoundsTree();o.raycast=acceleratedRaycast;
      // les vitres deviennent transparentes pour voir l'espace et les étoiles
      if(o.material&&o.material.name==='Glass'){o.material=o.material.clone();o.material.userData.cut=false;cutMaterial(o.material);Object.assign(o.material,{transparent:true,opacity:0.1,depthWrite:false,roughness:0.05,metalness:0});o.material.color.set(0x9fc6ff);o.receiveShadow=false}}});
    scene.add(decor);decor.updateMatrixWorld(true);
    const rc=new THREE.Raycaster(),dn=new THREE.Vector3(0,-1,0);rc.firstHitOnly=true;
    rc.set(new THREE.Vector3(0,3,0),dn);const f=rc.intersectObject(decor,true)[0];if(f){decor.position.y-=f.point.y;decor.updateMatrixWorld(true)}
    const ok=new Uint8Array(WALK.nx*WALK.nz),hh=new Float32Array(WALK.nx*WALK.nz).fill(NaN),o3=new THREE.Vector3();
    for(let j=0;j<WALK.nz;j++)for(let i=0;i<WALK.nx;i++){rc.set(o3.set(WALK.x0+i*WALK.st,3,WALK.z0+j*WALK.st),dn);const h=rc.intersectObject(decor,true).sort((a,b)=>a.distance-b.distance)[0];ok[j*WALK.nx+i]=h&&Math.abs(h.point.y)<0.3?1:0;if(h)hh[j*WALK.nx+i]=h.point.y}
    WALK.ok=ok;WALK.h=hh;
    // portes du décor : fermées au départ (infranchissables), ouvertes par le terminal des ordinateurs
    // portes du décor : dans le modèle elles sont ouvertes (rangées vers l'extérieur) ; au départ on les ferme en les faisant glisser
    // l'une vers l'autre jusqu'à se toucher, puis le terminal des ordinateurs les rouvre vers l'extérieur
    {const pairs=[['Main_Door_L_Accessories_0','Main_Door_R_Accessories_0','mid'],['Back_Door_L_Accessories_0','Back_Door_R_Accessories_0','back']];
     for(const [nl,nr,grp] of pairs){const L=decor.getObjectByName(nl),R=decor.getObjectByName(nr);if(!L||!R)continue;
       const bl=new THREE.Box3().setFromObject(L),br=new THREE.Box3().setFromObject(R),half=(br.min.x-bl.max.x)/2/decor.scale.x;
       for(const [o,sg] of [[L,1],[R,-1]]){const d={o,grp,t:0,p0:o.position.clone(),c:new THREE.Vector3(sg*half,0,0),cells:[]};o.position.add(d.c);DOORS.push(d)}}
     decor.updateMatrixWorld(true);
     for(const d of DOORS){const b=new THREE.Box3().setFromObject(d.o).expandByScalar(0.3);
       for(let j=0;j<WALK.nz;j++)for(let i=0;i<WALK.nx;i++){const x=WALK.x0+i*WALK.st,z=WALK.z0+j*WALK.st;if(x>=b.min.x&&x<=b.max.x&&z>=b.min.z&&z<=b.max.z){d.cells.push(j*WALK.nx+i);WALK.ok[j*WALK.nx+i]=0}}}}
    if(!isFree(S.x,S.z)){const p=nearestFree(S.x,S.z);S.x=p.x;S.z=p.z}
    // terminaux : porte principale (Controp_Port_1 du décor, donne la carte) et pont avant (prise posée sur une paroi du décor)
    const buildPorts=()=>{  // attend que le bras soit calibré (hauteur exacte du bout du bras)
    const y0=ARM.y;  // plots à la hauteur du bras tendu bien droit
    /* terminal de l'alarme : à l'ancienne place, côté passerelle, contre les portes du fond ; il coupe l'alarme */
    {const n=new THREE.Vector3(0,0,-1),o0=decor.getObjectByName('Controp_Port_1_Accessories_0_instance_0');if(o0)o0.visible=false;
     const w=wallHit(new THREE.Vector3(-2.04*2.5,y0,(11.6-8.25)*2.5),new THREE.Vector3(0,0,1))||new THREE.Vector3(-2.04*2.5,y0,12.25);
     PORTS.push(portDef(makeSocket(w,n),n,'Alarme',{panel:makePortPanel(-2.038*2.5,0.922*2.5+decor.position.y,(13.138-8.25)*2.5-0.012,Math.PI,0.38,0.22,"ARRÊT DE L'ALARME",6),kind:'alarm'}))}
    /* terminal de la porte : côté petite zone de départ, sous le panneau mural déjà présent (Table_3 instance_2), il ouvre les portes du fond */
    const old=decor.getObjectByName('Controp_Port_1_Accessories_0_instance_1');if(old)old.visible=false;  /* l'ancienne prise du décor laisse la place à la tienne */
    {const n=new THREE.Vector3(0,0,1),b1=new THREE.Box3(),b2=new THREE.Box3(),o1=decor.getObjectByName('Table_3_Control_Panels_0_instance_1'),o2=decor.getObjectByName('Table_3_Control_Panels_0_instance_2');
     const zs1=(13.138-8.25)*2.5;let zs2=2*12.975-zs1;if(o1&&o2){b1.setFromObject(o1);b2.setFromObject(o2);zs2=b2.max.z-(zs1-b1.min.z)}
     const w=wallHit(new THREE.Vector3(-2.04*2.5,y0,(14.6-8.25)*2.5),new THREE.Vector3(0,0,-1))||new THREE.Vector3(-2.04*2.5,y0,13.7);
     PORTS.push(portDef(makeSocket(w,n),n,'Porte principale',{panel:makePortPanel(-2.038*2.5,0.922*2.5+decor.position.y,zs2+0.012,0,0.38,0.22,'OUVERTURE DES PORTES',8),kind:'backdoors'}))}
    // terminal de la carte : sur la table holographique centrale, prise sur le socle juste sous son petit boîtier (Table_3)
    {const r2=new THREE.Raycaster(new THREE.Vector3(0,y0,(12.0-8.25)*2.5),new THREE.Vector3(0,0,-1),0,8);r2.firstHitOnly=true;
     const h=r2.intersectObject(decor,true).sort((a,b)=>a.distance-b.distance)[0],n=new THREE.Vector3(0,0,1);
     if(h){const fp=makeSocket(h.point,n);
       const pan=makePortPanel(0,0.773*2.5+decor.position.y+0.008,(10.499-8.25)*2.5+0.006,0,0.2,0.1,'COPIE DE LA CARTE',8);pan.rotation.x=-0.936;  // écran incliné du boîtier
       PORTS.push(portDef(fp,n,'Table holographique',{panel:pan,term:true,kind:'map'}))}}
    // terminal 2 : avant du pont, sous un des petits boîtiers muraux du décor (Front_Control_Panels), coordonnées de vol du destroyer
    {const dy=decor.position.y,box=new THREE.Vector3(-4.366*2.5,0.905*2.5+dy,-0.798*2.5-8.25*2.5),orig=new THREE.Vector3(-4,box.y,-20);
     const r2=new THREE.Raycaster(orig,box.clone().sub(orig).normalize(),0,12);r2.firstHitOnly=true;
     const hb=r2.intersectObject(decor,true).sort((a,b)=>a.distance-b.distance)[0];
     if(hb){const n=hb.face.normal.clone().transformDirection(hb.object.matrixWorld);n.y=0;n.normalize();if(n.dot(orig.clone().sub(hb.point))<0)n.negate();
       // écran du boîtier
       const pan=makePortPanel(hb.point.x+n.x*0.012,box.y,hb.point.z+n.z*0.012,Math.atan2(n.x,n.z),0.24,0.14,'FICHIERS VAISSEAUX',14);
       /* écran incrusté à plat sur la face inclinée du petit boîtier, sous ses boutons */
       {const sb=decor.getObjectByName('Front_Control_Panels_Control_Panels_0'),N=new THREE.Vector3(0.49,0.87,0.04).normalize(),U=new THREE.Vector3(0,1,0).addScaledVector(N,-N.y).normalize(),X=new THREE.Vector3().crossVectors(U,N);
        const c0=new THREE.Vector3(-10.757,2.286,-22.615).addScaledVector(U,0.12),rr=new THREE.Raycaster(c0.clone().addScaledVector(N,0.4),N.clone().negate(),0,1);
        const hh=sb?rr.intersectObject(sb,false)[0]:null;if(hh){const nn=hh.face.normal.clone().transformDirection(sb.matrixWorld);if(nn.dot(N)>0.9){N.copy(nn);U.set(0,1,0).addScaledVector(N,-N.y).normalize();X.crossVectors(U,N)}}
        const cp=(hh?hh.point:c0).clone().addScaledVector(N,0.004);pan.position.copy(cp);pan.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X,U,N))}
       // prise juste en dessous, à hauteur du bras, sur la paroi
       const r3=new THREE.Raycaster(new THREE.Vector3(hb.point.x+n.x*1.5,y0,hb.point.z+n.z*1.5),n.clone().negate(),0,3);r3.firstHitOnly=true;
       const hs=r3.intersectObject(decor,true).sort((a,b)=>a.distance-b.distance)[0];
       const sp=hs?hs.point.clone():new THREE.Vector3(hb.point.x,y0,hb.point.z),fp=makeSocket(sp,n);
       PORTS.push(portDef(fp,n,'Avant du pont',{kind:'ships',panel:pan}))}}
    // terminal 3 : ordinateurs sur le côté, prise posée sous le boîtier mural Table_4 (fichiers vaisseaux)
    {const bx=4.25*2.5,r2=new THREE.Raycaster(new THREE.Vector3(bx,y0,(7.6-8.25)*2.5),new THREE.Vector3(0,0,-1),0,4);
     const h=r2.intersectObject(decor,true).filter(q=>!DOORS.some(d=>d.o===q.object)).sort((a,b)=>a.distance-b.distance)[0],n=new THREE.Vector3(0,0,1);
     const pt=h?h.point.clone():new THREE.Vector3(bx,y0,(6.617-8.25)*2.5),fp=makeSocket(pt,n);
     PORTS.push(portDef(fp,n,'Ordinateurs',{kind:'doors',panel:makePortPanel(4.387*2.5,0.947*2.5+decor.position.y,(6.663-8.25)*2.5+0.012,0,0.28,0.16,'OUVERTURE DES PORTES',8)}))}
    for(const P0 of PORTS){const el=document.createElement('div');el.className='portTag';el.hidden=true;el.innerHTML='<i></i><span></span>';el.lastChild.textContent='Terminal · '+P0.name;document.body.appendChild(el);P0.el=el}
    };ARM.ready?buildPorts():(ARM.after=buildPorts);
    preloadShips();
  },e=>console.warn('décor',e));
});

function radialTex(inner,outer){
  const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');
  const r=g.createRadialGradient(64,64,0,64,64,64);r.addColorStop(0,inner);r.addColorStop(1,outer);
  g.fillStyle=r;g.fillRect(0,0,128,128);return new THREE.CanvasTexture(c);
}
// ombre douce qui suit le droïde
const blob=new THREE.Mesh(new THREE.PlaneGeometry(1.9,1.9),new THREE.MeshBasicMaterial({map:radialTex('rgba(0,0,0,.55)','rgba(0,0,0,0)'),transparent:true,depthWrite:false}));
blob.rotation.x=-Math.PI/2;blob.position.y=0.004;scene.add(blob);

// hiérarchie : rig (position, cap) > lift (hauteur) > lean (inclinaison) > modèle
const rig=new THREE.Group(),lift=new THREE.Group(),lean=new THREE.Group(),holder=new THREE.Group();
scene.add(rig);rig.add(lift);lift.add(lean);lean.add(holder);
const SC=0.7;holder.scale.setScalar(SC);  // C-23x réduit de 30 % par rapport au décor
const FOOT=1.05*SC; // distance centre du bas du corps -> sol (bas de la boule)

let P={};
const loadEl=document.getElementById('load');
const bin=await loadBin('assets/models/droid.glb');
new GLTFLoader().parse(bin,'',g=>{
  const m=g.scene;holder.add(m);
  m.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;o.material=robotMat(o.material)}});
  const n=s=>m.getObjectByName(s);
  P={base:n('02-Bas_du_corps')||n('02-Bas du corps'),top:n('01-Haut_du_corps')||n('01-Haut du corps'),
     ant:n('antenne'),ball:n('Roue02'),hub:n('roue01'),l1:n('lum01'),l2:n('lum02')};
  for(const l of [P.l1,P.l2]) if(l){const i=LEDS.indexOf(l.material);if(i>=0)LEDS.splice(i,1);l.material=l.material.clone();l.material.emissive=l.material.color.clone();l.material.emissiveIntensity=0}  // voyants près des yeux : gérés à part
  P.ballY=P.ball.position.y;P.antY=P.ant.position.y;
  P.hub.material=P.hub.material.clone();P.hub.material.emissive=new THREE.Color(0x5fb4ff);P.hub.material.emissiveIntensity=0;
  // hologramme : C-23x projette un vaisseau tiré au hasard (volume translucide + arêtes lumineuses + lignes de balayage)
  holo=new THREE.Group();planWrap=new THREE.Group();spin=new THREE.Group();planWrap.add(spin);holo.add(planWrap);
  planWrap.position.copy(HC);
  const lineMat=new THREE.LineBasicMaterial({color:0xa8e8ff,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
  const fillMat=new THREE.ShaderMaterial({
    uniforms:{uT:{value:0},uO:{value:0}},
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
    vertexShader:`varying vec3 vW;varying vec3 vN;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vN=normalize(mat3(modelMatrix)*normal);gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader:`uniform float uT,uO;varying vec3 vW;varying vec3 vN;
      void main(){vec3 v=normalize(cameraPosition-vW);float f=pow(1.-abs(dot(normalize(vN),v)),2.);
      float sc=.55+.45*sin(vW.y*140.-uT*5.);float band=smoothstep(.0,.06,.06-abs(fract(vW.y*.9-uT*.35)-.5));
      float a=(.05+f*.5)*sc+band*.22;gl_FragColor=vec4(vec3(.3,.78,1.)*a*uO,1.);}`
  });
  // le faisceau part exactement du carré gris du panneau de projection de la tête
  lensAnchor=new THREE.Object3D();lensAnchor.position.set(0.96,0.41,0.29);P.top.add(lensAnchor);
  const cg=new THREE.ConeGeometry(1,1,40,1,true);cg.translate(0,-0.5,0);
  const beamMat=new THREE.ShaderMaterial({uniforms:{uO:{value:0}},transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
    vertexShader:`varying float vL;varying vec3 vN;varying vec3 vV;void main(){vL=-position.y;vec4 w=modelMatrix*vec4(position,1.);vN=normalize(mat3(modelMatrix)*normal);vV=normalize(cameraPosition-w.xyz);gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader:`uniform float uO;varying float vL;varying vec3 vN;varying vec3 vV;void main(){float e=abs(dot(normalize(vN),vV));float a=e*e*(1.-smoothstep(.35,.95,vL))*(1.-vL*.3)*.35;gl_FragColor=vec4(vec3(.4,.82,1.)*a*uO,1.);}`});
  beam=new THREE.Mesh(cg,beamMat);holo.add(beam);
  for(let i=0;i<46;i++){const a=Math.random()*Math.PI*2,r=Math.sqrt(Math.random())*0.75,h=(Math.random()-0.5)*0.5;rayEnds.push(HC.x+Math.cos(a)*r,HC.y+h,HC.z+Math.sin(a)*r*0.7)}
  rayGeo=new THREE.BufferGeometry();rayGeo.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(46*6),3));
  const rayMat=new THREE.LineBasicMaterial({color:0x7fd6ff,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
  holo.add(new THREE.LineSegments(rayGeo,rayMat));
  const lens=new THREE.Sprite(new THREE.SpriteMaterial({map:radialTex('rgba(235,250,255,1)','rgba(80,180,255,0)'),blending:THREE.AdditiveBlending,depthWrite:false,transparent:true,opacity:0}));
  lens.scale.setScalar(0.3);holo.add(lens);
  const hl=new THREE.PointLight(0x5cc8ff,0,4);hl.position.copy(HC);holo.add(hl);
  holoMats={lineMat,fillMat,beamMat,rayMat,lens,hl};holder.add(holo);
  // écran de message holographique (mode Mission)
  msgCv=document.createElement('canvas');msgCv.width=1024;msgCv.height=640;
  msgTex=new THREE.CanvasTexture(msgCv);
  msgPanel=new THREE.Mesh(new THREE.PlaneGeometry(2.3,1.44),new THREE.MeshBasicMaterial({map:msgTex,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
  msgPanel.rotation.y=Math.PI;msgPanel.visible=false;planWrap.add(msgPanel);
  selfHolo=makeHolo(m);  // C-23x en hologramme (construit avant d'ajouter les pivots et le réacteur)
  // bras v2 : épaule = 1er axe à l'horizontale (pivote autour de la verticale), coude = 2e axe à la verticale (le 2e segment se lève / s'abaisse)
  m.updateMatrixWorld(true);
  {const b1=n('bras01'),b2=n('bras02'),sh=new THREE.Group();sh.position.set(-0.607,0.036,0.787);P.base.add(sh);P.base.updateMatrixWorld(true);sh.attach(b1);
   const e1=new THREE.Vector3();b2.getWorldPosition(e1);sh.worldToLocal(e1);
   const el=new THREE.Group();el.position.copy(e1);el.rotation.y=Math.atan2(-e1.x,-e1.z);sh.add(el);
   const elP=new THREE.Group();el.add(elP);sh.updateMatrixWorld(true);elP.attach(b2);elP.updateMatrixWorld(true);
   // bout du bras : point du 2e segment le plus éloigné du coude
   const inv=new THREE.Matrix4().copy(elP.matrixWorld).invert(),v=new THREE.Vector3(),tip=new THREE.Vector3();let best=0;
   b2.traverse(o=>{if(!o.isMesh)return;const pa=o.geometry.attributes.position;for(let i=0;i<pa.count;i++){v.fromBufferAttribute(pa,i).applyMatrix4(o.matrixWorld).applyMatrix4(inv);if(v.length()>best){best=v.length();tip.copy(v)}}});
   P.sh=sh;P.el=elP;P.tipA=new THREE.Object3D();P.tipA.position.copy(tip);elP.add(P.tipA);
   // calibrage de la pose de connexion : bras dans le prolongement de l'épaule, bout à hauteur des prises
   const shA=Math.atan2(0.607,-0.787),shY=wrap(shA-el.rotation.y);let elX=-Math.PI,bestE=1e9;const w=new THREE.Vector3();
   sh.rotation.y=shY;
   elP.rotation.x=elX;scene.updateMatrixWorld(true);P.tipA.getWorldPosition(w);const tipY=w.y;P.base.worldToLocal(w);
   const after=ARM.after;ARM={y:tipY,shY,elX,at:Math.atan2(-w.x,-w.z),r:Math.hypot(w.x,w.z)*SC,ready:true};sh.rotation.y=0;elP.rotation.x=0;if(after)after()}
  setupThruster();
  loadEl.remove();
},()=>{loadEl.textContent='Impossible de charger le modèle.'});

// ondes de l'antenne
const rings=[];
function setupRings(){
  for(let i=0;i<3;i++){
    const r=new THREE.Mesh(new THREE.TorusGeometry(1,0.018,8,64),new THREE.MeshBasicMaterial({color:0xff9a4a,transparent:true,opacity:0,depthWrite:false}));
    r.rotation.x=Math.PI/2;r.position.y=0.45;r.userData.t=i/3;P.ant.add(r);rings.push(r);
  }
}
// réacteur sous la roue en vol
let msgCv,msgTex,msgPanel,flame,flameLight,ring,holo,planWrap,spin,holoMats,lensAnchor,beam,rayGeo;
const rayEnds=[],HC=new THREE.Vector3(0,1.55,-4.8),HSIZE=1.7,AP=new THREE.Vector3(),_d=new THREE.Vector3(),_up=new THREE.Vector3(0,-1,0);
// fichiers projetables (un tiré au hasard à chaque projection, jamais deux fois de suite le même)
const SHIPS=[{f:'assets/models/tie_bomber.glb',t:'TIE bomber'},{f:'assets/models/lambda_shuttle.glb',t:'Imperial Lambda-class shuttle'}];
let curShipPicked=false,lastShip=-1,shipReady=false,curShip=null;
// matériaux du robot : peinture sur métal avec vernis (reflets), pièces en métal brut, taches de graisse et traces de brûlure près du réacteur
const ROBOT_INV={value:new THREE.Matrix4()};
const GRIME=`
float h3(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){return n3(p)*.5+n3(p*2.1)*.25+n3(p*4.3)*.125+n3(p*8.7)*.0625;}`;
const LEDS=[];
function robotMat(src){  // matériaux simples : seules les zones couleur métal reflètent la lumière ; les LED s'allument
  const name=src.name||'';
  if(/Led/.test(name)){const m=new THREE.MeshStandardMaterial({color:src.color.clone(),emissive:src.color.clone(),emissiveIntensity:2,toneMapped:false});m.name=name;
    m.userData.next=Math.random();LEDS.push(m);return m}
  const metal=/Métal|Metal/.test(name),glass=/Verre/.test(name);
  const m=new THREE.MeshStandardMaterial({color:src.color.clone(),map:src.map||null,metalness:metal?0.85:0,roughness:metal?0.25:glass?0.1:0.65,envMapIntensity:metal?1.3:0.8});
  m.name=name;return m;
}
// HOLOMAP : à gauche C-23x en hologramme 3D (30 %), à droite le plan 2D de la passerelle (70 %)
const hmMapCv=document.getElementById('hmMap'),hmDroidCv=document.getElementById('hmDroid');
let mapBase=null,MB=null,hmR=null,hmScene=null,hmCam=null,hmDroid=null;
function buildMapBase(){  // plan holographique : vue de dessus du décor (sans le plafond), remplissage selon la hauteur + arêtes lumineuses
  if(!decor||!WALK.h)return;
  let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
  for(let j=0;j<WALK.nz;j++)for(let i=0;i<WALK.nx;i++)if(!isNaN(WALK.h[j*WALK.nx+i])){const x=WALK.x0+i*WALK.st,z=WALK.z0+j*WALK.st;x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z)}
  x0-=0.5;x1+=0.5;z0-=0.5;z1+=0.5;const PPU=22,W=Math.round((x1-x0)*PPU),H=Math.round((z1-z0)*PPU);MB={x0,x1,z0,z1,PPU};
  const clip=`varying float vY;`,vs=`varying float vY;void main(){vec4 w=modelMatrix*vec4(position,1.);vY=w.y;gl_Position=projectionMatrix*viewMatrix*w;}`;
  const fill=new THREE.ShaderMaterial({side:THREE.DoubleSide,vertexShader:vs,fragmentShader:clip+`void main(){if(vY>1.5)discard;
    float a=vY<-0.3?0.18:vY<0.3?0.22:0.3+0.25*clamp(vY/1.4,0.,1.);vec3 c=vY<-0.3?vec3(.15,.4,.8):vY<0.3?vec3(.25,.6,1.):vec3(.5,.85,1.);gl_FragColor=vec4(c*a,a);}`});
  const line=new THREE.ShaderMaterial({vertexShader:vs,fragmentShader:clip+`void main(){if(vY>1.5)discard;gl_FragColor=vec4(vec3(.65,.9,1.)*.9,.9);}`});
  const sc=new THREE.Scene();decor.updateMatrixWorld(true);
  decor.traverse(o=>{if(!o.isMesh||o.material.name==='Glass')return;
    const m=new THREE.Mesh(o.geometry,fill);m.matrixAutoUpdate=false;m.matrix.copy(o.matrixWorld);sc.add(m);
    const l=new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry,35),line);l.matrixAutoUpdate=false;l.matrix.copy(o.matrixWorld);sc.add(l)});
  if(TERM)TERM.traverse(o=>{if(!o.isMesh)return;const m=new THREE.Mesh(o.geometry,fill);m.matrixAutoUpdate=false;m.matrix.copy(o.matrixWorld);sc.add(m);
    const l=new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry,35),line);l.matrixAutoUpdate=false;l.matrix.copy(o.matrixWorld);sc.add(l)});
  const cam=new THREE.OrthographicCamera(x0,x1,-z0,-z1,0.1,50);cam.position.set(0,20,0);cam.up.set(0,0,-1);cam.lookAt(0,0,0);
  const rt=new THREE.WebGLRenderTarget(W,H,{samples:4});const prev=renderer.getRenderTarget(),cc=renderer.getClearColor(new THREE.Color()),ca=renderer.getClearAlpha();
  renderer.setRenderTarget(rt);renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(sc,cam);
  const px=new Uint8Array(W*H*4);renderer.readRenderTargetPixels(rt,0,0,W,H,px);renderer.setRenderTarget(prev);renderer.setClearColor(cc,ca);rt.dispose();
  const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d'),img=g.createImageData(W,H);
  for(let y=0;y<H;y++)img.data.set(px.subarray((H-1-y)*W*4,(H-y)*W*4),y*W*4);g.putImageData(img,0,0);
  mapBase=c;sc.traverse(o=>{if(o.isLineSegments)o.geometry.dispose()});
}
/* plan projeté au-dessus de la table holographique pendant le téléchargement de la carte */
let tblHolo=null;
function makeTableHolo(){
  if(!mapBase){buildMapBase();if(!mapBase)return null}
  const top=decor.getObjectByName('HoloTabel_Bottom_Accessories_0'),bx=top?new THREE.Box3().setFromObject(top):new THREE.Box3(new THREE.Vector3(-1.5,0,2.6),new THREE.Vector3(1.5,2,5.5));
  const c=bx.getCenter(new THREE.Vector3()),wu=mapBase.width/MB.PPU,hu=mapBase.height/MB.PPU,k=3.4/Math.max(wu,hu);
  const tex=new THREE.CanvasTexture(mapBase);tex.colorSpace=THREE.SRGBColorSpace;
  const mat=new THREE.ShaderMaterial({uniforms:{map:{value:tex},uP:{value:0},uO:{value:0},uT:{value:0}},transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
    vertexShader:'varying vec2 vU;void main(){vU=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`uniform sampler2D map;uniform float uP,uO,uT;varying vec2 vU;void main(){vec4 t=texture2D(map,vU);float y=1.-vU.y;
      float rev=smoothstep(uP+0.02,uP-0.02,y);float edge=exp(-pow((y-uP)*60.,2.))*step(uP,0.995);
      float scan=0.85+0.15*sin(vU.y*400.+uT*12.);vec3 col=vec3(0.45,0.82,1.)*(t.a*scan*rev*1.3)+vec3(0.7,0.95,1.)*edge*0.9;
      gl_FragColor=vec4(col*uO,1.);}`});
  const g=new THREE.Group();const ci=Math.round((c.x-WALK.x0)/WALK.st),cj=Math.round((c.z-WALK.z0)/WALK.st),ty=WALK.h[cj*WALK.nx+ci];g.position.set(c.x,(isFinite(ty)&&ty<4?ty:2)+0.6,c.z);
  const pl=new THREE.Mesh(new THREE.PlaneGeometry(wu*k,hu*k),mat);pl.rotation.x=-Math.PI/2;g.add(pl);
  const cone=new THREE.Mesh(new THREE.CylinderGeometry(1.75,0.35,0.55,40,1,true),new THREE.MeshBasicMaterial({color:0x5cc8ff,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
  cone.position.y=-0.275;g.add(cone);g.visible=false;scene.add(g);return {g,mat,cone};
}
function drawMap(){
  const r=hmMapCv.getBoundingClientRect(),dpr=Math.min(devicePixelRatio,2),W=Math.max(1,r.width*dpr|0),H=Math.max(1,r.height*dpr|0);
  if(hmMapCv.width!==W||hmMapCv.height!==H){hmMapCv.width=W;hmMapCv.height=H}
  const g=hmMapCv.getContext('2d');g.clearRect(0,0,W,H);
  if(!S.hasMap){  // pas encore de carte : aucune donnée à droite
    g.fillStyle='rgba(140,215,255,.75)';g.textAlign='center';g.font=`600 ${22*dpr}px "Barlow Condensed",sans-serif`;g.fillText('AUCUNE DONNÉE',W/2,H/2-12*dpr);
    g.font=`${13*dpr}px "Barlow Condensed",sans-serif`;g.fillStyle='rgba(140,215,255,'+(0.45+0.35*Math.abs(Math.sin(T*2)))+')';g.fillText('CONNECTE-TOI AU TERMINAL DE LA TABLE HOLOGRAPHIQUE',W/2,H/2+16*dpr);g.textAlign='start';return}
  if(!mapBase){buildMapBase();if(!mapBase)return}
  const k=Math.min(W*0.94/mapBase.width,H*0.92/mapBase.height),ox=(W-mapBase.width*k)/2,oy=(H-mapBase.height*k)/2;
  g.globalAlpha=0.88+0.12*Math.sin(T*7)*Math.sin(T*2.3);g.shadowColor='#5cc8ff';g.shadowBlur=6*dpr;
  g.drawImage(mapBase,ox,oy,mapBase.width*k,mapBase.height*k);g.globalAlpha=1;g.shadowBlur=0;
  const P2=(x,z)=>[ox+(x-MB.x0)*MB.PPU*k,oy+(z-MB.z0)*MB.PPU*k],u=MB.PPU*k;   // vue de dessus : x vers la droite, l'avant de la passerelle (vitres) en haut
  const sy=oy+((T*0.25)%1)*mapBase.height*k;g.fillStyle='rgba(140,220,255,.12)';g.fillRect(ox,sy,mapBase.width*k,3*dpr);
  g.font=`${12*dpr}px "Barlow Condensed",sans-serif`;g.textBaseline='middle';
  /* terminaux affichés directement sur la carte, en bleu très clair */ for(const P0 of PORTS){const [px,py]=P2(P0.p.x,P0.p.z),pul=1+0.25*Math.sin(T*4);
    g.strokeStyle='#e6f7ff';g.shadowColor='#bfe9ff';g.shadowBlur=10*dpr;g.lineWidth=2*dpr;g.beginPath();g.arc(px,py,6*dpr*pul,0,7);g.stroke();g.shadowBlur=0;
    g.fillStyle='#f2fbff';const lb='TERMINAL · '+P0.name.toUpperCase(),tw=g.measureText(lb).width;g.fillText(lb,px+10*dpr+tw>W-6?Math.max(4*dpr,px-10*dpr-tw):px+10*dpr,py)}
  if(S.at&&S.auto){const [tx,ty]=P2(S.at.x,S.at.z);g.strokeStyle='rgba(255,255,255,.5)';g.lineWidth=1.5*dpr;g.setLineDash([4*dpr,4*dpr]);g.beginPath();g.moveTo(...P2(S.x,S.z));g.lineTo(tx,ty);g.stroke();g.setLineDash([])}
  const [rx,ry]=P2(S.x,S.z),a=Math.atan2(-Math.cos(S.yaw),-Math.sin(S.yaw));  // avant = (-sin yaw, -cos yaw) en (x, z)
  g.save();g.translate(rx,ry);g.rotate(a);g.fillStyle='#ffffff';g.shadowColor='#7fd6ff';g.shadowBlur=12*dpr;
  g.beginPath();g.moveTo(12*dpr,0);g.lineTo(-7*dpr,7*dpr);g.lineTo(-3*dpr,0);g.lineTo(-7*dpr,-7*dpr);g.closePath();g.fill();g.restore();
  g.strokeStyle='rgba(255,255,255,.35)';g.lineWidth=1.5*dpr;g.beginPath();g.arc(rx,ry,(0.75*u)*(1+0.5*((T*1.5)%1)),0,7);g.stroke();
}
let hfR=null,hfScene,hfCam,hfShips=null;  /* Fichiers : hologrammes des vaisseaux copiés */
function drawFiles(){
  const cv=document.getElementById('hmFiles'),has=!!S.has_ships;document.getElementById('hmEmpty').hidden=has;document.getElementById('hmSlots').hidden=!has;
  if(!has){if(hfR){hfR.clear()}return}
  if(!hfShips){if(SHIPS.some(sh=>!sh.g)){SHIPS.forEach(loadShip);return}
    hfShips=SHIPS.map(sh=>{const g=sh.g.clone(true),lm=holoMats.lineMat.clone(),fm=holoMats.fillMat.clone();lm.opacity=0.9;fm.uniforms={uT:{value:0},uO:{value:1}};
      g.traverse(o=>{if(o.isLineSegments)o.material=lm;else if(o.isMesh)o.material=fm});g.userData.fm=fm;g.rotation.x=0.35;return g});
    document.getElementById('hmSlots').innerHTML=SHIPS.map(sh=>'<div><span></span></div>').join('');
    [...document.querySelectorAll('#hmSlots span')].forEach((el,i)=>{el.textContent=SHIPS[i].t;const k=document.createElement('i');k.textContent='Fichier '+String(i+1).padStart(2,'0')+' · copié';el.appendChild(k)})}
  if(!hfR){hfR=new THREE.WebGLRenderer({canvas:cv,alpha:true,antialias:true});hfR.setScissorTest(true);hfScene=new THREE.Scene();hfCam=new THREE.PerspectiveCamera(30,1,0.1,50);hfCam.position.set(0,1.4,6.4);hfCam.lookAt(0,0,0)}
  const r=cv.getBoundingClientRect();if(r.width<2)return;const dpr=Math.min(devicePixelRatio,2);
  if(cv.width!==(r.width*dpr|0)||cv.height!==(r.height*dpr|0)){hfR.setPixelRatio(dpr);hfR.setSize(r.width,r.height,false)}
  hfR.setScissor(0,0,r.width,r.height);hfR.setViewport(0,0,r.width,r.height);hfR.setClearColor(0,0);hfR.clear();
  const top=30,n=hfShips.length,hh=(r.height-top)/n;
  hfShips.forEach((g,i)=>{const y=r.height-top-(i+1)*hh+18;  /* place pour le nom sous chaque hologramme */
    hfR.setViewport(0,y,r.width,hh-18);hfR.setScissor(0,y,r.width,hh-18);hfCam.aspect=r.width/(hh-18);hfCam.updateProjectionMatrix();
    hfScene.add(g);g.rotation.y=T*0.5+i*1.7;g.userData.fm.uniforms.uT.value=T;hfR.render(hfScene,hfCam);hfScene.remove(g)});
}
function drawDroid(){
  if(!selfHolo)return;
  if(!hmR){hmR=new THREE.WebGLRenderer({canvas:hmDroidCv,alpha:true,antialias:true});hmScene=new THREE.Scene();hmCam=new THREE.PerspectiveCamera(32,1,0.1,50);hmCam.position.set(0,1.3,7.2);hmCam.lookAt(0,0,0);
    hmDroid=selfHolo.clone(true);const lm=holoMats.lineMat.clone(),fm=holoMats.fillMat.clone();lm.opacity=0.85;fm.uniforms={uT:{value:0},uO:{value:1}};
    hmDroid.traverse(o=>{if(o.isLineSegments)o.material=lm;else if(o.isMesh)o.material=fm});hmDroid.userData.fm=fm;hmScene.add(hmDroid)}
  const r=hmDroidCv.getBoundingClientRect();if(r.width<2)return;
  const dpr=Math.min(devicePixelRatio,2);if(hmDroidCv.width!==(r.width*dpr|0)||hmDroidCv.height!==(r.height*dpr|0)){hmR.setPixelRatio(dpr);hmR.setSize(r.width,r.height,false);hmCam.aspect=r.width/r.height;hmCam.updateProjectionMatrix()}
  hmDroid.rotation.y+=0.01;hmDroid.userData.fm.uniforms.uT.value=T;hmR.render(hmScene,hmCam);
}
// terminal de données construit pour la scène : caisson métallique, écran, bandeau lumineux et prise ronde
function makeTerminal(x,y0,z){
  const g=new THREE.Group();g.position.set(x,y0,z);scene.add(g);
  const metal=new THREE.MeshStandardMaterial({color:0x2b2f36,metalness:0.65,roughness:0.42}),dark=new THREE.MeshStandardMaterial({color:0x15181d,metalness:0.5,roughness:0.6});
  const add=(geo,mat,px,py,pz)=>{const m=new THREE.Mesh(geo,mat);m.position.set(px,py,pz);m.castShadow=m.receiveShadow=true;g.add(m);return m};
  add(new THREE.BoxGeometry(1.15,1.7,0.42),metal,0,0.85,0);                       // caisson
  add(new THREE.BoxGeometry(1.25,0.08,0.5),dark,0,1.74,0);                          // chapeau
  add(new THREE.BoxGeometry(1.25,0.1,0.5),dark,0,0.05,0);                           // socle
  add(new THREE.BoxGeometry(0.86,0.6,0.04),dark,0,1.3,0.21);                        // cadre de l'écran
  const strip=add(new THREE.BoxGeometry(0.86,0.035,0.02),new THREE.MeshBasicMaterial({color:0x58c4ff,toneMapped:false}),0,0.94,0.225);  // bandeau lumineux
  add(new THREE.CylinderGeometry(0.15,0.15,0.05,32).rotateX(Math.PI/2),dark,0,0.6,0.215);                                                // prise
  add(new THREE.TorusGeometry(0.11,0.018,10,32),new THREE.MeshStandardMaterial({color:0x9aa3ad,metalness:0.9,roughness:0.25}),0,0.6,0.245);
  add(new THREE.CylinderGeometry(0.05,0.05,0.02,20).rotateX(Math.PI/2),new THREE.MeshBasicMaterial({color:0x0a0d12}),0,0.6,0.25);
  const cv=document.createElement('canvas');cv.width=320;cv.height=200;const tex=new THREE.CanvasTexture(cv);tex.colorSpace=THREE.SRGBColorSpace;
  const scr=new THREE.Mesh(new THREE.PlaneGeometry(0.76,0.5),new THREE.MeshBasicMaterial({map:tex,toneMapped:false}));scr.position.set(0,1.3,0.232);g.add(scr);
  g.traverse(o=>{if(o.isMesh){o.geometry.computeBoundsTree();o.raycast=acceleratedRaycast}});
  g.userData={cv,tex,t:0,last:-1,strip,port:new THREE.Vector3(x,y0+0.6,z+0.25)};g.updateMatrixWorld(true);return g;
}
function idleTerminal(g){  // écran au repos
  if(T-g.userData.last<0.5)return;g.userData.last=T;const c=g.userData.cv.getContext('2d'),W=320,H=200;
  c.fillStyle='#03070c';c.fillRect(0,0,W,H);c.fillStyle='#7fd0ff';c.font='bold 20px monospace';c.fillText('TERMINAL',16,36);
  c.font='14px monospace';c.fillStyle='#3f8fc0';c.fillText('CARTE DE LA PASSERELLE',16,62);c.fillText('DONNÉES DISPONIBLES',16,82);
  if(Math.floor(T*2)%2){c.fillStyle='#ffb072';c.fillText('> CONNECTEZ UNE UNITÉ',16,160)}g.userData.tex.needsUpdate=true;
  g.userData.strip.material.color.setHex(0x2a6f99);
}
function makePortPanel(x,y,z,rotY,w,h,title,dur=8){  // écran posé exactement sur l'écran d'un boîtier mural du décor
  const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=rotY;g.visible=false;scene.add(g);
  const cv=document.createElement('canvas');cv.width=256;cv.height=160;const tex=new THREE.CanvasTexture(cv);tex.colorSpace=THREE.SRGBColorSpace;
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:tex,toneMapped:false})));
  g.userData={cv,tex,t:0,last:0,title,dur};return g;
}
function updatePortPanel(g,dt){
  g.userData.t+=dt;const t=g.userData.t;
  if(t-g.userData.last>0.12){g.userData.last=t;
    const c=g.userData.cv.getContext('2d'),W=g.userData.cv.width,H=g.userData.cv.height,p=Math.min(1,t/g.userData.dur);g.userData.strip&&g.userData.strip.material.color.setHex(Math.random()<0.5?0x58c4ff:0x1d5a80);
    c.fillStyle='#03070c';c.fillRect(0,0,W,H);c.font='bold 18px monospace';c.fillStyle='#7fd0ff';
    c.fillText(p<1?g.userData.title:'TRANSFERT OK',12,28);
    c.font='13px monospace';c.fillStyle='#3f8fc0';for(let i=0;i<4;i++){let l='';for(let k=0;k<8;k++)l+=(Math.random()*256|0).toString(16).padStart(2,'0')+' ';c.fillText(l.slice(0,26),12,52+i*16)}
    c.strokeStyle='#7fd0ff';c.lineWidth=2;c.strokeRect(12,122,W-24,22);c.fillStyle=p<1?'#7fd0ff':'#8dffb0';c.fillRect(15,125,(W-30)*p,16);
    c.fillStyle='#03070c';c.font='bold 13px monospace';c.fillText(Math.round(p*100)+' %',W/2-14,138);
    g.userData.tex.needsUpdate=true}
}
function makeHolo(src){
  src.updateMatrixWorld(true);const inv=new THREE.Matrix4().copy(src.matrixWorld).invert(),inner=new THREE.Group();
  src.traverse(o=>{if(o.isMesh&&o.material.blending!==THREE.AdditiveBlending){
    const geo=o.geometry;if(!geo.attributes.normal)geo.computeVertexNormals();const mx=inv.clone().multiply(o.matrixWorld);
    const ln=new THREE.LineSegments(new THREE.EdgesGeometry(geo,30),holoMats.lineMat);ln.matrixAutoUpdate=false;ln.matrix.copy(mx);inner.add(ln);
    const f=new THREE.Mesh(geo,holoMats.fillMat);f.matrixAutoUpdate=false;f.matrix.copy(mx);inner.add(f);
  }});
  inner.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(inner),c=box.getCenter(new THREE.Vector3()),sz=box.getSize(new THREE.Vector3());
  const g=new THREE.Group();g.scale.setScalar(HSIZE/Math.max(sz.x,sz.y,sz.z));inner.position.copy(c).multiplyScalar(-1);g.add(inner);return g;
}
let selfHolo=null;
function showSelf(){spin.clear();spin.add(selfHolo);shipReady=true;curShip=null;document.getElementById('credit').textContent=''}
function loadShip(sh){if(sh.p)return sh.p;sh.p=loadBin(sh.f).then(bin=>new Promise(res=>{
  new GLTFLoader().parse(bin,'',gl=>{sh.g=makeHolo(gl.scene);res(sh.g)})}));return sh.p}
function preloadShips(){let i=0;const next=()=>{if(i<SHIPS.length)loadShip(SHIPS[i++]).then(()=>setTimeout(next,400))};setTimeout(next,1500)}  // préchargés un par un en arrière-plan
function pickShip(){
  let i;do{i=Math.floor(Math.random()*SHIPS.length)}while(SHIPS.length>1&&i===lastShip);lastShip=i;
  const sh=SHIPS[i];shipReady=false;curShip=sh;
  const go=g=>{if(curShip!==sh)return;spin.clear();spin.add(g);shipReady=true;
    document.getElementById('credit').textContent='Hologramme : '+sh.t+' · modèle StarWars-Universe (Sketchfab), CC BY-NC-SA 4.0'};
  if(sh.g){go(sh.g);return}
  loadShip(sh).then(go);
}
function setupThruster(){
  flame=new THREE.Sprite(new THREE.SpriteMaterial({map:radialTex('rgba(150,210,255,1)','rgba(60,140,255,0)'),blending:THREE.AdditiveBlending,depthWrite:false,transparent:true,opacity:0}));
  flame.position.set(0,-0.3,0);P.hub.add(flame);
  ring=new THREE.Mesh(new THREE.TorusGeometry(0.34,0.045,10,48),new THREE.MeshBasicMaterial({color:0x9fd4ff,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));
  ring.rotation.x=Math.PI/2;ring.position.y=-0.1;P.hub.add(ring);
  flameLight=new THREE.PointLight(0x7cc4ff,0,4);flameLight.position.set(0,-0.5,0);P.hub.add(flameLight);
}

// messages diffusés en mode Mission, écrits dans un alphabet inventé pour C-23x
const COORDS=[  // coordonnées de vol du destroyer, affichées en hologramme pendant la copie
  ['COORDONNEES DE VOL','DESTROYER STELLAIRE','CAP 127.4 / 33.9','VITESSE LUMIERE 1.5'],
  ['ITINERAIRE','SECTEUR ANOAT','POINT DE SAUT 7','ARRIVEE 04:12']];
const MSGS=[
  ['TRANSMISSION ENTRANTE','SIGNAL VERROUILLE','SECTEUR 7 COORDONNEES RECUES','FIN DE TRANSMISSION'],
  ['MESSAGE PRIORITAIRE','UNITE C-23X','RETOUR A LA BASE IMMEDIAT','CODE 4417'],
  ['CANAL SECURISE OUVERT','CARGAISON LOCALISEE','HANGAR 12 NIVEAU 3','RESTER EN ECOUTE']];
// chaque caractère reçoit un glyphe fait de segments sur une grille 4x6, toujours le même pour un caractère donné
const SEG=[[0,0,4,0],[0,6,4,6],[0,3,4,3],[0,0,0,6],[4,0,4,6],[2,0,2,6],[0,0,4,6],[4,0,0,6],[0,0,2,3],[2,3,4,0],[0,6,2,3],[2,3,4,6],[0,3,4,0],[0,6,4,3],[2,0,4,3],[0,3,2,6]];
const glyphs={};
function glyph(ch){
  if(glyphs[ch])return glyphs[ch];
  let h=ch.charCodeAt(0)*2654435761>>>0;const g=[];const n=3+(h%3);
  for(let i=0;i<n;i++){h=(h*1103515245+12345)>>>0;const sgm=SEG[(h>>>8)%SEG.length];if(!g.includes(sgm))g.push(sgm)}
  return glyphs[ch]=g;
}
function drawMsg(){
  const c=msgCv.getContext('2d'),W=1024,H=640;c.clearRect(0,0,W,H);
  c.fillStyle='rgba(20,90,200,0.32)';c.beginPath();c.roundRect(16,16,W-32,H-32,38);c.fill();
  c.strokeStyle='rgba(90,170,255,0.18)';c.lineWidth=1;
  for(let x=40;x<W-30;x+=32){c.beginPath();c.moveTo(x,30);c.lineTo(x,H-30);c.stroke()}
  for(let y=40;y<H-30;y+=32){c.beginPath();c.moveTo(30,y);c.lineTo(W-30,y);c.stroke()}
  c.shadowColor='#7fd0ff';c.shadowBlur=14;c.strokeStyle='#d8f2ff';c.lineWidth=5;c.lineCap='square';
  c.beginPath();c.roundRect(16,16,W-32,H-32,38);c.stroke();
  // cadre : barre de titre biseautée, jauges et voyants
  c.lineWidth=4;c.beginPath();c.moveTo(60,70);c.lineTo(300,70);c.lineTo(330,40);c.lineTo(700,40);c.lineTo(730,70);c.lineTo(W-60,70);c.stroke();
  c.fillStyle='#d8f2ff';const bl=Math.floor(T*3)%4;
  for(let i=0;i<4;i++){c.globalAlpha=i===bl?1:0.35;c.beginPath();c.arc(W-90-i*28,46,7,0,7);c.fill()}c.globalAlpha=1;
  for(let i=0;i<10;i++){c.fillRect(56,110+i*20,i<(Math.floor(T*4)%11)?34:14,8)}
  c.lineWidth=3;c.strokeRect(W-120,H-170,60,110);c.fillRect(W-112,H-68-((T*40)%94),44,6);
  // texte qui s'écrit ligne par ligne
  const m=S.msg||[];let left=Math.floor(S.msgT*18),y=130;
  c.lineWidth=5;c.lineCap='round';
  for(const line of m){
    let x=130;
    for(const ch of line){
      if(left--<=0)break;
      if(ch!==' '){c.beginPath();for(const sg of glyph(ch)){c.moveTo(x+sg[0]*6,y+sg[1]*6);c.lineTo(x+sg[2]*6,y+sg[3]*6)}c.stroke()}
      x+=ch===' '?22:34;
    }
    if(left<=0){if(Math.floor(T*3)%2)c.fillRect(x+4,y,16,36);break}
    y+=100;
  }
  c.shadowBlur=0;
}

// état
const S={roll:false,fly:false,scan:false,x:0,z:23,yaw:0,v:0,turn:0,h:0,hv:0,pitch:0,bank:0,ant:0,antYaw:0,antV:0,scanT:0,scanBase:0,lockYaw:null,wasLocked:false,arm:false,armT:0,rotB:0,topLook:0,holo:false,proj:false,portsKnown:false,hasMap:false,holoScan:false,mTop:0,mTopErr:9,showT:0,cyc:-1,mis:false,mp:'',mScan:false,rev:false,revT:0,opened:{mid:false,back:false},turnAway:null,taT:0,taFrom:0,flyGo:false,path:null,mDist:99,auto:false,ap:'',annoy:0.2,joy:0.2,since:0,bluffCd:0,stT:0,lookCam:0,sprint:0,lookT:0,lookH:0,lookA:0,orb0:0,apT:0,at:null,nextEv:0,flyLeft:0,react:'',grr:false,grrT:0,gT:0,grrNo:0,mHeadT:0,mProjT:0,msgT:0,msg:null,lastDraw:0,holoT:0,headT:0,pivot:0,prevV:0};
const keys=new Set();
const ph=()=>document.createElement('button');  // actions retirées de l'interface mais encore utilisées par le mode autonome
const btn={roll:ph(),fly:document.getElementById('bFly'),scan:document.getElementById('bScan'),arm:ph(),proj:ph(),holo:ph(),mis:document.getElementById('bMis'),grr:ph(),auto:document.getElementById('bAuto')};
function flash(b){if(!b||!b.isConnected)return;b.classList.add('flash');clearTimeout(b._ft);b._ft=setTimeout(()=>b.classList.remove('flash'),2000)}
// prise à portée : à moins d'environ 1 m de la place de connexion
function portInReach(){let b=null,bd=1.6;for(const P0 of PORTS){const d=Math.hypot(P0.mt.x-S.x,P0.mt.z-S.z);if(d<bd){bd=d;b=P0}}return b}
/* sons : fond sonore en boucle dès le début du jeu (le navigateur attend la première touche ou le premier clic) */
const SND={bg:new Audio('assets/sounds/alarme.mp3'),dl:new Audio('assets/sounds/telechargement.mp3')};SND.bg.loop=true;SND.bg.volume=0.55;SND.dl.loop=true;SND.dl.volume=0.9;SND.jet=new Audio('assets/sounds/reacteur.mp3');SND.jet.loop=true;SND.jet.volume=0;
const VOX={map:new Audio('assets/sounds/replique1.mp3'),backdoors:new Audio('assets/sounds/replique2.mp3'),doors:new Audio('assets/sounds/replique3.mp3')};  /* répliques de C-23x : plans trouvés, premières portes, grandes portes du pont */
const startBg=()=>{if(S.alarmOff||!S.opened.back)return;SND.bg.play().then(()=>{removeEventListener('keydown',startBg);removeEventListener('pointerdown',startBg)}).catch(()=>{})};
/* l'alarme ne se déclenche qu'une fois la première porte ouverte (voir la boucle) */
const MISSIONS=[['back',"Ouvrir la porte de la zone d'arrivée"],['map','Trouver la carte · table holographique'],['alarm',"Couper l'alarme · contre les portes du fond"],['mid','Ouvrir les portes du milieu · ordinateurs'],['ships','Copier les fichiers vaisseaux · avant du pont']];
const TUTO={i:0,shown:-1,acc:0,y0:0,okT:0,steps:[
  {t:'Avance avec <kbd>Z</kbd> ou <kbd>↑</kbd>',ok:dt=>(TUTO.acc+=Math.max(0,S.v)*dt)>2.5},
  {t:'Tourne avec <kbd>Q</kbd> et <kbd>D</kbd>',ok:()=>Math.abs(wrap(S.yaw-TUTO.y0))>1.1},
  {t:'Recule avec <kbd>S</kbd>',ok:dt=>(TUTO.acc+=Math.max(0,-S.v)*dt)>0.8},
  {t:'Décolle avec <kbd>Espace</kbd>',ok:()=>S.fly&&S.h>0.6},
  {t:'Pose-toi avec <kbd>Espace</kbd>',ok:()=>!S.fly&&S.h<0.05},
  {t:'Ouvre la Holomap avec <kbd>E</kbd>',ok:()=>S.holo},
  {t:'Referme la Holomap avec <kbd>E</kbd>',ok:()=>!S.holo},
  {t:"Active l'antenne avec <kbd>A</kbd> pour repérer le terminal",ok:()=>S.scan&&S.scanT>4.8},
  {t:'Approche-toi du terminal sous le panneau et appuie sur <kbd>E</kbd> pour ouvrir les portes',ok:()=>S.opened.back}]};
function hint(t){const h=document.getElementById('hint');h.textContent=t;h.classList.add('show');clearTimeout(h._t);h._t=setTimeout(()=>h.classList.remove('show'),2200)}
// une seule action à la fois, sauf Voler qui peut se combiner avec l'antenne ou l'hologramme
const MAIN=['fly','scan','mis'],OK_WITH={fly:['scan','mis'],scan:['fly'],mis:['fly']};  // la Holomap (W) se superpose à tout
function exclusive(k){
  if(k==='mis'){S.holo=false;S.proj=false}
  if(S.auto&&k!=='auto')toggleAuto();
  for(const j of MAIN)if(j!==k&&S[j]&&!(OK_WITH[k]||[]).includes(j)){if(j==='mis')toggle('mis');else setFlag(j,false)}
}
// E : se connecter / se déconnecter près d'une prise, sinon ouvrir ou fermer la Holomap
function pressE(){  /* E : près d'un terminal = se connecter / se déconnecter ; ailleurs = ouvrir ou fermer la Holomap (avec son hologramme projeté devant lui) */
  if(S.mis){toggle('mis');return}
  if(portInReach()&&!S.holo){toggle('mis');return}
  S.holo=!S.holo;S.proj=S.holo;btn.mis.setAttribute('aria-pressed',S.holo);flash(btn.mis);label()}
function pressA(){toggle('scan')}  /* A : juste l'antenne, pour détecter les terminaux */
function toggle(k){
  if(!S[k]&&MAIN.includes(k)&&!(k==='mis'&&!portInReach()))exclusive(k);
  if(k==='mis'&&!S.mis){const np=portInReach();if(!np){hint("Approche-toi d'un terminal pour te connecter");return}
    MT=np.mt;MYAW=np.yaw;PORTW.copy(np.p);S.portObj=np}
  flash(btn[k]);const wasConn=k==='mis'&&S.mis&&['arm','turn','show'].includes(S.mp);S[k]=!S[k];
  if(k==='fly'&&S.fly)CAM.reset=true;  // en vol : vue automatiquement derrière lui
  if(wasConn){S.turnAway=S.yaw+wrap(MYAW+Math.PI-S.yaw);S.taT=-1}  // fini avec le terminal : il se retourne, prêt à repartir
  if(k==='mis'){S.mp=S.mis?'go':'';S.path=null;S.mDist=99;if(S.mis)S.flyGo=S.fly;S.mScan=false;if(!S.mis)S.wasLocked=false}if(k==='scan'&&S.scan){S.scanT=0;S.lockYaw=null;S.scanBase=S.antYaw;S.wasLocked=false}btn[k].setAttribute('aria-pressed',S[k]);label()}
// MODE AUTONOME : il se balade (parfois en volant) ; quand il capte un signal il pile, ouvre l'antenne,
// se rapproche de la source, puis fait autre chose (hologramme, bras, râler…) avant de repartir
function setFlag(k,v){if(S[k]===v)return;if(k==='scan'&&v){S.scanT=0;S.lockYaw=null;S.scanBase=S.antYaw;S.wasLocked=false}S[k]=v;btn[k].setAttribute('aria-pressed',v);label()}
function rndTarget(){let x,z,n=0;do{const a=Math.random()*Math.PI*2,r=2+Math.random()*12;x=S.x+Math.cos(a)*r;z=S.z+Math.sin(a)*r}while((Math.hypot(x-S.x,z-S.z)<2.5||!isFree(x,z))&&++n<60);S.at={x,z}}
function autoNext(){S.apT=0;S.nextEv=3+Math.random()*4}  // impulsif : il ne tient pas en place
function toggleAuto(){if(!S.auto)for(const j of MAIN)if(S[j]){if(j==='mis')toggle('mis');else setFlag(j,false)}
  S.auto=!S.auto;btn.auto.setAttribute('aria-pressed',S.auto);
  if(S.auto){if(S.mis)toggle('mis');setFlag('roll',false);S.ap='wander';S.at=null;autoNext()}
  else{S.ap='';for(const k of ['scan','holo','arm','fly'])setFlag(k,false)}
  label();
}
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
function startle(){if(S.mis||S.holo||S.grr||S.stT>0)return;S.stT=1e-4;S.annoy=Math.min(1,S.annoy+0.25)}
function grumble(){if(S.grr)return;S.grr=true;S.gT=0;btn.grr.setAttribute('aria-pressed',true);label()}
function label(){
  const t=[];if(S.roll)t.push('roule');if(S.fly)t.push('vole');if(S.scan||S.holoScan||S.mScan)t.push(S.wasLocked?'a trouvé un signal':'cherche un signal');if(S.arm)t.push('tend le bras');if(S.proj)t.push('projette son hologramme');if(S.auto)t.push({wander:'se balade',watch:'te regarde, intrigué',bluff:'te fait face, pas impressionné',sulk:'boude',spin:'est content de lui',bored:"s'ennuie",look:'regarde autour de lui',brake:'pile !',scan:'a capté quelque chose',approach:'fonce vers le signal',inspect:'tourne autour pour inspecter',react:'réagit'}[S.ap]||'autonome');if(S.grr)t.push('râle');if(S.mis)t.push({go:'va vers la prise',land:'se pose',align:'se met en place',arm:'se connecte à la prise',turn:'tourne la tête',show:'transmet les données de la base'}[S.mp]);
  document.getElementById('state').textContent=t.length?'C-23x '+t.join(', '):'Au repos';
}
btn.fly.onclick=()=>toggle('fly');btn.scan.onclick=()=>pressA();btn.mis.onclick=()=>pressE();btn.auto.onclick=()=>toggleAuto();
// touches lues selon le caractère tapé (clavier AZERTY) : ZQSD pour piloter, Espace voler, A capter, E se connecter, W hologramme, R autonome
const map={arrowup:'f',z:'f',arrowdown:'b',s:'b',arrowleft:'l',q:'l',arrowright:'r',d:'r'};
const kOf=e=>(e.key||'').toLowerCase();
addEventListener('keydown',e=>{
  if(e.target.closest&&e.target.closest('button')&&e.key===' ')e.preventDefault();
  const k=kOf(e);if(e.key==='Shift'){CAM.reset=true;CAM.off=wrap(CAM.off);return}if(e.repeat&&!map[k])return;
  if(S.mis&&(k===' '||map[k])){e.preventDefault();if(!e.repeat)hint('Déconnecte-toi (E) pour bouger');return}
  if(S.holo&&map[k]){e.preventDefault();if(!e.repeat)hint('Ferme la Holomap (E) pour bouger');return}
  if(k===' '){e.preventDefault();toggle('fly')}
  else if(k==='a')pressA();else if(k==='e')pressE();
  else if(map[k]){keys.add(map[k]);e.preventDefault()}
});
addEventListener('keyup',e=>{const k=kOf(e);if(map[k])keys.delete(map[k])});
addEventListener('blur',()=>keys.clear());
// clic sur C-23x (sans faire tourner la caméra) : il sursaute
{const rc=new THREE.Raycaster(),pt=new THREE.Vector2();let d0=null;
 canvas.addEventListener('pointerdown',e=>{d0=[e.clientX,e.clientY]});
 canvas.addEventListener('pointerup',e=>{if(mouseLocked()||!d0||Math.hypot(e.clientX-d0[0],e.clientY-d0[1])>5)return;
   const r=canvas.getBoundingClientRect();pt.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height)*2+1);
   rc.setFromCamera(pt,camera);if(rc.intersectObject(holder,true).some(h=>h.object.isMesh&&h.object.material.blending!==THREE.AdditiveBlending)){clickOnRobot=true;startle()}})}

const _cp=new THREE.Vector3(),_pv=new THREE.Vector3();
const damp=(a,b,k,dt)=>a+(b-a)*(1-Math.exp(-k*dt));
const clock=new THREE.Clock();let T=0;
function tick(){
  const dt=Math.min(clock.getDelta(),0.05);T+=dt;
  // pilotage : clavier prioritaire, sinon circuit automatique si « Rouler »
  const manual=keys.size>0&&!S.mis&&!S.holo;  // connecté (ou en train de se connecter) : il reste bloqué sur la prise, les touches de pilotage sont ignorées
  let tv=0,tt=0;
  if(manual){
    tv=(keys.has('f')?3.6:0)-(keys.has('b')?2.2:0);  // Z avance, S recule (sans se retourner)
    tt=(keys.has('l')?2.0:0)-(keys.has('r')?2.0:0)}
  else if(S.grr){
    // râler : « non » deux fois de la tête, demi-tour brusque, il s'en va bras levé, puis se calme
    if(S.gT>=1.4&&S.gT<2.4){const p0=(S.gT-1.4)/1.0,p1=Math.min(1,(S.gT+dt-1.4)/1.0),e=x=>1-Math.pow(1-x,3);S.yaw+=Math.PI*(e(p1)-e(p0))}
    else if(S.gT>=2.4&&S.gT<4.9)tv=3.0;
  }
  else if(S.stT>0){
    // clic sur lui : sursaut impulsif en arrière, puis il râle (s'il est déjà agacé) ou te fixe, intrigué
    S.stT+=dt;tv=S.stT<0.35?-3.2:0;
    if(S.stT>0.9){S.stT=0;if(S.annoy>0.45)grumble();else S.lookCam=2.2}
  }
  else if(S.auto){
    // caractère : impulsif, râleur, courageux, curieux — avec une humeur (agacement, joie, ennui) qui oriente ses choix
    S.apT+=dt;S.lookT=0;
    const steer=(tx,tz,vmax)=>{const dx=tx-S.x,dz=tz-S.z,dist=Math.hypot(dx,dz);let df=Math.atan2(-dx,-dz)-S.yaw;df=wrap(df);
      tt=THREE.MathUtils.clamp(df*3,-2.2,2.2);tv=Math.min(vmax,dist*1.6+0.1)*(Math.cos(df)>0.5?1:0.2);return dist};
    const steerTo=(tx,tz,vmax)=>{  // suit un chemin calculé qui contourne les obstacles (en vol : tout droit)
      if(S.h>0.6)return steer(tx,tz,vmax);
      const key=tx.toFixed(2)+','+tz.toFixed(2);
      if(S.apKey!==key||!S.apPath){S.apPath=findPath(S.x,S.z,tx,tz);S.apKey=key}
      while(S.apPath.length>1&&Math.hypot(S.apPath[0].x-S.x,S.apPath[0].z-S.z)<0.8)S.apPath.shift();
      steer(S.apPath[0].x,S.apPath[0].z,vmax);if(S.apPath.length>1)tv=Math.max(tv,Math.min(vmax,1.6));
      return Math.hypot(tx-S.x,tz-S.z)};
    const face=(ang,k=3)=>{const df=wrap(ang-S.yaw);tt=THREE.MathUtils.clamp(df*k,-2.2,2.2);return Math.abs(df)};
    const camAng=Math.atan2(-(camera.position.x-S.x),-(camera.position.z-S.z));
    const camDist=Math.hypot(camera.position.x-S.x,camera.position.z-S.z);
    const go=(ph)=>{S.ap=ph;S.apT=0;label()};
    if(S.ap==='wander'){
      if(!S.at)rndTarget();
      S.sprint=Math.max(0,S.sprint-dt);
      if(Math.random()<dt*0.18){rndTarget();S.sprint=1.2+Math.random()}            // impulsif : nouvelle idée, il fonce
      const bored=Math.min(1,S.since/30);
      if(steerTo(S.at.x,S.at.z,S.sprint>0?3.9:2.6-bored*1.2)<0.5)rndTarget();          // l'ennui le ralentit
      if(S.flyLeft>0){S.flyLeft-=dt;if(S.flyLeft<=0)setFlag('fly',false)}
      if(camDist<4.2&&S.bluffCd<=0&&!S.fly){go('bluff');S.bluffCd=12}             // courageux : tu t'approches trop, il te fait face
      else if(S.apT>S.nextEv){
        if(S.annoy>0.75){go('sulk')}                                                 // trop agacé : il boude
        else if(S.joy>0.65){go('spin');S.antV+=30}                                   // trop content : petit tour de joie
        else if(bored>0.8&&Math.random()<0.5){go('bored')}
        else{const r=Math.random(),pg=0.08+S.annoy*0.2;
          if(r<0.36){go('brake');setFlag('scan',true)}
          else if(r<0.5){go('look');S.lookA=(Math.random()<0.5?-1:1)*(0.8+Math.random()*0.6)}
          else if(r<0.62){go('watch')}
          else if(r<0.74&&!S.fly){setFlag('fly',true);S.flyLeft=4+Math.random()*4;autoNext()}
          else if(r<0.74+pg){grumble();autoNext()}
          else autoNext()}}
    }else if(S.ap==='look'){                                                         // curieux : regarde d'un côté puis de l'autre
      S.lookT=S.apT<1.1?S.lookA:S.apT<2.3?-S.lookA:0;
      if(S.apT>3){go('wander');autoNext()}
    }else if(S.ap==='watch'){                                                        // curieux de toi : il se tourne et te fixe
      face(camAng,2);S.lookT=THREE.MathUtils.clamp(wrap(camAng-S.yaw),-1.2,1.2);
      if(S.apT>1.6&&S.apT<2.1)S.lookT+=Math.sin((S.apT-1.6)*Math.PI*4)*0.15;    // petit mouvement de tête interrogateur
      if(S.apT>3.2){go('wander');autoNext()}
    }else if(S.ap==='bluff'){                                                        // courageux : face à toi, il bombe le torse et avance d'un coup
      const off=face(camAng,4);
      if(S.apT>0.8&&S.apT<1.15)tv=3.4;
      if(S.apT>2.4){if(camDist<4.2&&Math.random()<0.6)grumble();go('wander');autoNext()}
    }else if(S.ap==='sulk'){                                                         // râleur : il boude, dos tourné, et jette un œil de temps en temps
      face(camAng+Math.PI,2.5);
      S.lookT=(S.apT>2.6&&S.apT<3.3)?1.1:(S.apT>5&&S.apT<5.5)?-1.0:0;
      S.annoy=Math.max(0,S.annoy-dt*0.08);
      if(S.apT>7){S.annoy=Math.min(S.annoy,0.3);go('wander');autoNext()}
    }else if(S.ap==='spin'){                                                         // content : un tour complet sur lui-même
      if(S.apT<1.4){const e=x=>x<.5?2*x*x:1-Math.pow(-2*x+2,2)/2,p0=S.apT/1.4,p1=Math.min(1,(S.apT+dt)/1.4);S.yaw+=Math.PI*2*(e(p1)-e(p0))}
      if(S.apT>2.2){S.joy=0.25;go('wander');autoNext()}
    }else if(S.ap==='bored'){                                                        // ennui : il traîne, la tête balaie lentement, il soupire
      if(!S.at)rndTarget();if(steerTo(S.at.x,S.at.z,0.6)<0.5)rndTarget();
      S.lookT=Math.sin(S.apT*0.8)*0.9;
      if(S.apT>6){S.since=Math.min(S.since,12);go('wander');autoNext()}
    }else if(S.ap==='brake'){if(S.apT>0.6)go('scan')}
    else if(S.ap==='scan'){
      if(S.wasLocked&&S.scanT>4.5+0.5){
        const a=S.yaw+S.rotB+P.top.rotation.y+S.antYaw,d=2.4+Math.random()*1.4;
        let x=S.x-Math.sin(a)*d,z=S.z-Math.cos(a)*d;const r=Math.hypot(x,z);if(r>5.5){x*=5.5/r;z*=5.5/r}
        S.at={x,z};setFlag('scan',false);go('approach')}
    }else if(S.ap==='approach'){                                                     // courageux : il fonce droit dessus
      if(steerTo(S.at.x,S.at.z,3.2)<1.4||S.apT>9){go('inspect');S.orb0=Math.atan2(S.z-S.at.z,S.x-S.at.x)}
    }else if(S.ap==='inspect'){                                                      // curieux : il fait le tour en fixant la source
      const th=S.orb0+S.apT*1.5;steer(S.at.x+Math.cos(th)*1.4,S.at.z+Math.sin(th)*1.4,1.8);
      S.lookT=THREE.MathUtils.clamp(wrap(Math.atan2(-(S.at.x-S.x),-(S.at.z-S.z))-S.yaw),-1.5,1.5);
      if(S.apT>4.2){
        const r=Math.random();S.react=r<0.3?'holo':r<0.55?'arm':r<0.8?'grr':'none';
        if(S.react==='none'&&Math.random()<0.6)S.react='grr';                       // râleur : rien d'intéressant ? il râle
        if(S.react==='holo'){setFlag('proj',true);S.joy+=0.45;S.since=0}
        else if(S.react==='arm'){setFlag('arm',true);S.joy+=0.2;S.since=0}
        else{if(S.react==='grr')grumble();S.annoy+=0.3}
        go('react')}
    }else if(S.ap==='react'){
      const dur={holo:10,arm:3.5,grr:0,none:1}[S.react];
      if(S.apT>dur){setFlag('proj',false);setFlag('arm',false);if(S.apT>dur+1.2){S.at=null;go('wander');autoNext()}}
    }
  }
  // ouverture des portes : elles glissent de l'intérieur vers l'extérieur, puis le passage devient libre
  for(const d of DOORS){if(!S.opened[d.grp]||d.t>=1)continue;d.t=Math.min(1,d.t+dt/2.4);const e=d.t<.5?2*d.t*d.t:1-Math.pow(-2*d.t+2,2)/2;
    d.o.position.copy(d.p0).addScaledVector(d.c,1-e);if(d.t>=1)for(const c of d.cells)WALK.ok[c]=Math.abs(WALK.h[c])<0.3?1:0}
  if(S.turnAway!=null&&S.armT<0.15&&!manual){  // demi-tour après le terminal
    if(S.taT<0){S.taT=0;S.taFrom=S.yaw;CAM.reset=true}
    S.taT=Math.min(1,S.taT+dt/0.9);const e=x=>x<.5?2*x*x:1-Math.pow(-2*x+2,2)/2;S.yaw=S.taFrom+(S.turnAway-S.taFrom)*e(S.taT);
    if(S.taT>=1)S.turnAway=null}
  else if(S.mis&&S.mp==='land'){S.v=0;if(S.h<0.03){S.mp='arm';label()}}  // il se pose avant de se connecter
  else if(S.mis&&S.mp==='go'){
    // connexion : il glisse jusqu'à la bonne distance de la prise SANS se retourner ; seul le bas du corps pivotera ensuite
    S.v=0;const dx=MT.x-S.x,dz=MT.z-S.z,d=Math.hypot(dx,dz);S.mDist=d;
    if(d>0.02){const st=Math.min(d,1.4*dt);S.x+=dx/d*st;S.z+=dz/d*st}
    else{S.x=MT.x;S.z=MT.z;if(S.flyGo&&S.fly){S.mp='land';setFlag('fly',false)}else S.mp='arm';label()}
  }
  else if(S.mis&&S.mp){S.v=0}  // en place devant la prise : il ne bouge plus
  else if(S.roll){tv=2.9;tt=1.2}
  // humeur : l'agacement et la joie retombent doucement, l'ennui monte quand il ne trouve rien
  S.annoy=THREE.MathUtils.clamp(S.annoy-dt*0.015,0,1);S.joy=THREE.MathUtils.clamp(S.joy-dt*0.02,0,1);
  if(S.auto)S.since+=dt;S.bluffCd=Math.max(0,S.bluffCd-dt);S.lookCam=Math.max(0,S.lookCam-dt);
  if(S.grr){S.gT+=dt;
    S.grrNo=S.gT<1.4?0.5*Math.sin(S.gT*Math.PI*2/0.7):0;
    S.grrT=damp(S.grrT,S.gT>1.5&&S.gT<4.9?1:0,S.gT<4.9?5:3,dt);
    if(S.gT>5.9){S.grr=false;S.grrNo=0;btn.grr.setAttribute('aria-pressed',false);label()}
  }else S.grrT=damp(S.grrT,0,3,dt);
  S.v=damp(S.v,tv,S.auto&&S.ap==='brake'?12:3,dt);S.turn=damp(S.turn,tt,4,dt);  // en mode autonome, il pile net quand il capte
  const acc=(S.v-S.prevV)/Math.max(dt,1e-4);S.prevV=S.v;
  S.yaw+=S.turn*dt*(Math.abs(S.v)>0.05||manual||S.mis||S.auto?1:0);
  {const nx=S.x-Math.sin(S.yaw)*S.v*dt,nz=S.z-Math.cos(S.yaw)*S.v*dt;
   // au sol, il ne traverse ni les consoles ni les murs et ne tombe pas dans les fosses ; en vol il passe au-dessus
   const rr=S.mis&&Math.hypot(S.x-MT.x,S.z-MT.z)<2.6?0.35:0.75;  // près de la prise, il peut se coller au mur
   if(S.h>0.6||isFree(nx,nz,rr)||!isFree(S.x,S.z,rr)){S.x=nx;S.z=nz}  // s'il est déjà coincé, il peut toujours se dégager
   else if(isFree(nx,S.z,rr)){S.x=nx;S.v*=0.9}          // il glisse le long de l'obstacle
   else if(isFree(S.x,nz,rr)){S.z=nz;S.v*=0.9}
   else{S.v*=0.2;if(S.auto&&S.ap==='wander')S.at=null}}
  rig.position.set(S.x,0,S.z);rig.rotation.y=S.yaw;

  // vol
  const th=S.fly?1.5:0;
  S.h=damp(S.h,th,S.fly?1.6:2.4,dt);
  const air=Math.min(S.h/1.5,1);
  const bob=air*(Math.sin(T*2.1)*0.08+Math.sin(T*3.7)*0.03);
  lift.position.y=S.h+bob;
  S.pivot=damp(S.pivot,S.fly?FOOT:0,3,dt);
  lean.position.y=S.pivot;holder.position.y=FOOT-S.pivot;

  // inclinaison : vers l'avant avec la vitesse et l'accélération, vers l'intérieur dans les virages
  let brk=S.auto&&S.ap==='brake'?Math.sin(Math.min(1,S.apT/0.7)*Math.PI)*0.28:0;  // coup de frein : il pique du nez
  if(S.auto&&S.ap==='bluff'&&S.apT>0.3&&S.apT<1.4)brk+=0.12;                         // il se penche vers toi, menaçant
  if(S.auto&&S.ap==='bored')brk+=Math.max(0,Math.sin(S.apT*2.1))*0.07;             // soupirs
  if(S.stT>0&&S.stT<0.7)brk-=Math.sin(S.stT/0.7*Math.PI)*0.22;                     // sursaut : il part en arrière
  const tp=-Math.min(S.v/3.6,1)*0.22-THREE.MathUtils.clamp(acc,-3,3)*0.035+air*Math.sin(T*1.3)*0.04-brk;
  const tb=THREE.MathUtils.clamp(S.turn*S.v*0.07,-0.28,0.28)+air*Math.sin(T*0.9)*0.05;
  const jolt=S.grr&&S.gT>=1.4&&S.gT<2.4?Math.sin((S.gT-1.4)/1.0*Math.PI)*0.14:0;
  S.pitch=damp(S.pitch,tp,5,dt);S.bank=damp(S.bank,tb,5,dt);
  lean.rotation.set(S.pitch,0,S.bank+jolt);

  if(P.ball){
    if(!S.fly||S.h<0.05)P.ball.rotation.x-=S.v*dt/(0.29*SC);
    // en vol, la roue rentre dans le corps et les réacteurs autour s'allument
    const rin=Math.min(air*2.5,1);
    P.ball.position.y=P.ballY+rin*0.56;
    S.topLook=damp(S.topLook,S.turn*0.25*Math.sign(S.v||1),3,dt);
    // antenne : se lève de quelques degrés et balaie quand il capte
    // capter : l'antenne cherche dans toutes les directions, puis se verrouille sur un signal
    let tgt,tilt=0;
    const SEARCH=4.5,u=S.scanT-SEARCH;
    if(S.scan||S.holoScan||S.mScan){
      S.scanT+=dt;
      if(S.scanT<SEARCH){tgt=S.scanBase+S.scanT*2.4+Math.sin(S.scanT*1.3)*1.2;tilt=0.14*(0.6+0.4*Math.sin(S.scanT*2.3))}
      else{
        // signal trouvé : l'antenne se tourne vers la prise et la suit
        const np=nearestPort();if(np)PORTW.copy(np.p);
        const aP=Math.atan2(-(PORTW.x-S.x),-(PORTW.z-S.z))-(S.yaw+S.rotB+P.top.rotation.y);
        S.lockYaw=S.antYaw+wrap(aP-S.antYaw);
        tgt=S.lockYaw+(u<0.5?0:u<0.9?0.09:u<1.3?-0.05:0);tilt=0.14;
      }
    }else if(Object.values(VOX).some(v=>!v.paused)){  /* réplique en cours : l'antenne tourne comme s'il recevait un signal */
      if(S.voxT==null){S.voxT=0;S.voxBase=S.antYaw}S.voxT+=dt;
      tgt=S.voxBase+S.voxT*3.2+Math.sin(S.voxT*9)*0.12;tilt=0.16+0.04*Math.sin(S.voxT*14);
    }else{S.voxT=null;tgt=Math.round(S.antYaw/(Math.PI*2))*Math.PI*2}
    S.antV+=((tgt-S.antYaw)*28-S.antV*6.5)*dt;S.antYaw+=S.antV*dt;
    S.ant=damp(S.ant,tilt,3,dt);
    P.ant.rotation.set(S.ant,S.antYaw,0,'YXZ');
    const locked=(S.scan||S.holoScan||S.mScan)&&S.scanT>=SEARCH;
    // au repos, les deux petits voyants à côté des yeux clignotent doucement, en décalé
    let la=Math.max(0,Math.sin(T*2.6))**3*1.6+(Math.random()<0.004?2:0),lb=Math.max(0,Math.sin(T*2.6+2.2))**3*1.6;
    if((S.scan||S.holoScan||S.mScan)&&!locked){const on=Math.sin(T*14)>0;la=on?2.5:0.2;lb=on?0.2:2.5}
    else if(locked){la=lb=u<0.6?(Math.sin(u*40)>0?3:0.3):2.2}
    if(S.grr){la=lb=Math.sin(T*20)>0?3:0.3}  // râler : voyants qui s'affolent
    else if(S.auto&&S.ap==='spin'){const o=Math.sin(T*16)>0;la=o?3:0.2;lb=o?0.2:3}
    else if(S.auto&&S.ap==='sulk')la=lb=0;
    else if(S.auto&&S.ap==='watch')la=lb=0.9+0.6*Math.sin(T*3);
    for(const L0 of LEDS)if(T>L0.userData.next){const on=L0.emissiveIntensity<1;L0.emissiveIntensity=on?2.2:0.04;L0.userData.next=T+(on?0.15+Math.random()*0.9:0.1+Math.random()*0.6)}  // LED rouges et blanches : allumées / éteintes au hasard
    if(P.l1)P.l1.material.emissiveIntensity=damp(P.l1.material.emissiveIntensity,la,14,dt);
    if(P.l2)P.l2.material.emissiveIntensity=damp(P.l2.material.emissiveIntensity,lb,14,dt);
    if(locked!==S.wasLocked){S.wasLocked=locked;label()}
    // BRAS : le bas du corps tourne pour amener le bras sous l'œil, puis le bras se tend tout droit devant lui
    const armOn=S.arm||(S.mis&&(['arm','head','scan','turn','show'].includes(S.mp)||(S.mp==='go'&&S.mDist<3&&!S.flyGo)));
    const misAim=S.rotB+wrap(wrap(MYAW-S.yaw-ARM.at)-S.rotB);  // le bas du corps tourne (par le plus court) pour pointer le bras vers la prise
    const rotTarget=armOn&&S.mis?misAim:(S.armT>0.05?S.rotB:S.rotB+wrap(-S.rotB));
    S.rotB=damp(S.rotB,rotTarget,3.5,dt);
    const inPlace=Math.abs(S.rotB-rotTarget)<0.08;
    S.armT=damp(S.armT,armOn&&inPlace?1:0,armOn?3:5,dt);
    // mission : bras branché -> la tête se tourne à l'opposé du bras -> message holographique
    if(S.mis&&S.mp==='arm'&&S.armT>0.9){S.mp='turn';label()}
    {const want=S.mis&&['turn','show'].includes(S.mp)&&S.portObj&&S.portObj.kind!=='map'?wrap(MYAW+Math.PI+1.88-S.yaw):0;S.mTop+=wrap(want-S.mTop)*(1-Math.exp(-2.5*dt));S.mTopErr=Math.abs(wrap(want-S.mTop))}  // tête : projecteur à l'opposé du bras
    // signal trouvé : la tête revient et amène le projecteur devant, puis le message s'affiche
    if(S.mis&&S.mp==='turn'&&S.mTopErr<0.05){S.mp='show';S.showT=0;S.cyc=-1;label()}
    P.base.rotation.y=S.rotB;
    const ar=S.armT;
    // râler : il lève le bras en l'air et le secoue (prioritaire sur les autres poses du bras)
    const g=S.grrT,shk=Math.sin(T*11);
    // poses : connexion = bras tendu calibré ; sinon 1er segment à l'horizontale vers l'extérieur, 2e segment dressé à la verticale
    const shY=S.mis?ARM.shY:1.6,elX=S.mis?ARM.elX:-Math.PI/2;
    P.sh.rotation.y=ar*shY*(1-g)+g*1.4;
    P.el.rotation.x=ar*elX*(1-g)+g*(-Math.PI/2-0.3+0.35*shk);
    // HOLOGRAMME : la tête tourne pour amener le projecteur devant, l'antenne capte, puis l'hologramme s'affiche devant lui
    S.headT=damp(S.headT,S.proj?1:0,S.proj?2.5:4,dt);
    const cA=wrap(Math.atan2(-(camera.position.x-S.x),-(camera.position.z-S.z))-S.yaw-S.rotB-S.topLook);
    S.lookH=damp(S.lookH,S.lookCam>0?THREE.MathUtils.clamp(cA,-1.6,1.6):(S.auto?S.lookT:0),4,dt);
    P.top.rotation.y=S.topLook-S.rotB+S.headT*1.88+S.mTop+S.grrNo+S.lookH;  // râler : la tête fait « non »
    // W : la tête tourne puis il projette son propre plan
    if(S.proj&&S.headT>0.6&&!curShipPicked&&selfHolo&&!(S.mis&&S.mp==='show')){curShipPicked=true;showSelf()}
    if(!S.proj)curShipPicked=false;
    const selfOn=S.proj&&S.headT>0.9;
    // E connecté : il alterne les documents (messages) et les vaisseaux enregistrés, toutes les 7 secondes
    let msgMode=false;
    if(S.mis&&S.mp==='show'){S.showT+=dt;const cyc=Math.floor(S.showT/7);
      const kind=S.portObj&&S.portObj.kind;   // porte : carte (pas de projection) · pont : vaisseaux ennemis · ascenseur : documents
      if(cyc!==S.cyc){S.cyc=cyc;if(kind==='coords'){S.msgT=0;S.msg=COORDS[cyc%COORDS.length]}else if(kind==='ships')pickShip()}
      msgMode=kind==='coords'}
    const showHolo=msgMode||(S.mis&&S.mp==='show'&&shipReady&&S.portObj&&S.portObj.kind==='ships')||(!(S.mis&&S.mp==='show')&&selfOn&&shipReady);
    msgPanel.visible=msgMode;spin.visible=!msgMode;
    // en mission, la tête et l'hologramme sont à l'opposé du bras branché
    holo.rotation.y=S.mis&&(S.mp==='turn'||S.mp==='show')?wrap(MYAW+Math.PI-S.yaw):0;  // hologramme dans l'axe opposé au bras
    S.holoT=damp(S.holoT,showHolo?1:0,showHolo?2.5:8,dt);
    const hT=S.holoT;holo.visible=hT>0.01;
    const cr=document.getElementById('credit');
    if(msgMode&&S.msg){const n=Math.floor(S.msgT*18);cr.textContent='Décodé : '+S.msg.join(' / ').slice(0,n)}
    else if(msgMode)cr.textContent='';
    cr.style.opacity=hT>0.5?1:0;
    if(msgMode&&hT>0.05){S.msgT+=dt;if(T-S.lastDraw>0.05){S.lastDraw=T;drawMsg();msgTex.needsUpdate=true}msgPanel.material.opacity=hT*(0.85+0.15*Math.random())}
    if(holo.visible){
      lensAnchor.getWorldPosition(AP);holo.updateMatrixWorld();holo.worldToLocal(AP);
      _d.copy(HC).sub(AP);const len=_d.length();_d.normalize();
      beam.position.copy(AP);beam.quaternion.setFromUnitVectors(_up,_d);beam.scale.set(0.8,len,0.8);
      const rp=rayGeo.attributes.position.array;
      for(let i=0;i<46;i++){rp[i*6]=AP.x;rp[i*6+1]=AP.y;rp[i*6+2]=AP.z;rp[i*6+3]=rayEnds[i*3];rp[i*6+4]=rayEnds[i*3+1];rp[i*6+5]=rayEnds[i*3+2]}
      rayGeo.attributes.position.needsUpdate=true;
      holoMats.lens.position.copy(AP);
      spin.rotation.y+=dt*0.45;
      const fl=hT*(0.8+0.2*Math.random());
      holoMats.lineMat.opacity=0.7*fl;holoMats.fillMat.uniforms.uO.value=fl;holoMats.fillMat.uniforms.uT.value=T;
      holoMats.beamMat.uniforms.uO.value=fl;holoMats.rayMat.opacity=0.12*fl*(0.6+0.4*Math.random());
      holoMats.lens.material.opacity=fl;holoMats.lens.scale.setScalar(0.24+0.07*Math.random());holoMats.hl.intensity=3*fl;
      planWrap.position.x=HC.x+(Math.random()<0.04?(Math.random()-0.5)*0.06:0);
      planWrap.scale.set(1,0.15+0.85*hT,1);
    }
    const f=rin*(0.85+Math.random()*0.3);
    flame.material.opacity=f;SND.jet.volume=Math.min(1,rin);if(rin>0.03&&SND.jet.paused)SND.jet.play().catch(()=>{});else if(rin<=0.03&&!SND.jet.paused){SND.jet.pause();SND.jet.currentTime=0}  /* son du réacteur tant qu'il brûle */
    flame.scale.set(1.1*f+0.01,1.6*f+0.01,1);flameLight.intensity=f*6;
    ring.material.opacity=f;P.hub.material.emissiveIntensity=rin*0.8;
  }
  blob.position.set(S.x,0.004,S.z);
  const s=1-air*0.45;blob.scale.setScalar(s);blob.material.opacity=1-air*0.6;

  {const en=Math.min(1,S.since/30),md=THREE.MathUtils.clamp(0.5+S.joy*0.5-S.annoy*0.45-en*0.15,0,1),pc=v=>Math.round(v*100);
   for(const [k,v] of [['A',S.annoy],['J',S.joy],['E',en]]){document.getElementById('m'+k).style.width=pc(v)+'%';document.getElementById('v'+k).textContent=pc(v)+' %'}
   document.getElementById('ringArc').setAttribute('stroke-dasharray',`${(md*100).toFixed(1)} 100`);
   document.getElementById('ringV').textContent=pc(md)+'%'}
  // la caméra suit le droïde
  {if(CAM.reset){CAM.off=damp(CAM.off,0,6,dt);CAM.pitch=damp(CAM.pitch,0.26,6,dt);if(Math.abs(CAM.off)<0.01)CAM.reset=false}  // Maj : retour en vue 3e personne derrière lui
   // quand il se tourne exprès vers toi (curiosité, bluff, bouderie), la caméra ne le suit pas pour qu'il puisse te faire face
   // la caméra ne suit son orientation que lorsqu'il roule : quand il pivote sur place (mise en place devant la prise, connexion…), elle reste où elle est
   const follow=S.fly||S.turnAway!=null?1:S.mis||(S.auto&&['watch','bluff','sulk'].includes(S.ap))?0:Math.min(1,Math.abs(S.v)/1.2);
   CAM.yaw+=wrap(S.yaw-CAM.yaw)*(1-Math.exp(-3*dt*follow));
   const a=CAM.yaw+CAM.off,p=CAM.pitch,ty=lift.position.y+1.05;
   CAM.tgt.set(S.x,ty,S.z);
   _cp.set(S.x+Math.sin(a)*Math.cos(p)*CAM.dist,ty+Math.sin(p)*CAM.dist+0.6,S.z+Math.cos(a)*Math.cos(p)*CAM.dist);
   camera.position.lerp(_cp,1-Math.exp(-6*dt));
   camera.lookAt(S.x-Math.sin(CAM.yaw)*1.5,ty-0.35,S.z-Math.cos(CAM.yaw)*1.5);
   CUT.t.value.copy(CAM.tgt)}
  // repères à l'écran : toutes les prises de la carte quand l'antenne capte ; la plus proche (celle qu'il vise) en blanc
  {const on=S.scan&&S.wasLocked&&!S.holo,np=on?nearestPort():null;  // prises visibles seulement pendant que l'antenne est active
   for(const P0 of PORTS){P0.el.hidden=!on||(!S.hasMap&&P0!==np);if(P0.el.hidden)continue;P0.el.classList.toggle('sel',P0===np);
     _pv.copy(P0.p).project(camera);let x=(_pv.x*0.5+0.5)*innerWidth,y=(-_pv.y*0.5+0.5)*innerHeight;
     if(_pv.z>1){x=innerWidth-x;y=innerHeight-30}
     x=Math.min(innerWidth-260,Math.max(innerWidth>760?280:20,x));y=Math.min(innerHeight-30,Math.max(20,y));P0.el.style.transform=`translate(${x-14}px,${y-14}px)`}}
  holder.updateMatrixWorld();ROBOT_INV.value.copy(holder.matrixWorld).invert();
  document.getElementById('reach').classList.toggle('show',!S.mis&&!!portInReach());
  for(const k of ['fly','scan','auto'])btn[k].classList.toggle('on',!!S[k]);btn.mis.classList.toggle('on',S.mis);btn.scan.classList.toggle('on',S.scan);btn.mis.classList.toggle('on',S.mis||S.holo);btn.mis.style.opacity=S.mis||portInReach()?1:0.55;  // boutons allumés en orange tant que l'action est active
  {const gp=document.getElementById('goals'),showG=S.opened.back;  /* les missions apparaissent une fois le premier terminal utilisé */
   if(showG&&gp.style.display==='none'){gp.style.display='';setTimeout(()=>hint('Nouvelles missions disponibles'),2600)}}
  {const done={back:S.opened.back,map:S.hasMap,alarm:!!S.alarmOff,mid:S.opened.mid,ships:!!S.has_ships};let first=true,all=true;
   if(!MISSIONS.built){MISSIONS.built=true;for(const id of ['goalList','hmMiss'])document.getElementById(id).innerHTML=MISSIONS.map(m=>'<li data-k="'+m[0]+'"></li>').join('')+(id==='goalList'?'<li data-k="won">Mission accomplie · toutes les données sont récupérées</li>':'');
     document.querySelectorAll('#goalList li,#hmMiss li').forEach(li=>{const m=MISSIONS.find(q=>q[0]===li.dataset.k);if(m)li.textContent=m[1]})}
   for(const m of MISSIONS){const ok=done[m[0]];for(const li of document.querySelectorAll('[data-k="'+m[0]+'"]')){li.classList.toggle('ok',ok);li.classList.toggle('now',!ok&&first)}if(!ok){first=false;all=false}}
   document.querySelector('#goalList [data-k="won"]').classList.toggle('now',all);
   if(all&&!S.won){S.won=true;hint('Mission accomplie · toutes les données sont récupérées')}}
  /* didacticiel de la zone d'arrivée : une étape après l'autre, il finit par l'ouverture des portes */
  {const TS=TUTO.steps;if(S.opened.back&&TUTO.i<TS.length-1)TUTO.i=TS.length-1;  /* portes déjà ouvertes : on saute à la fin */
   if(TUTO.i<TS.length&&!S.won){const st=TS[TUTO.i],el=document.getElementById('tuto');
     if(TUTO.shown!==TUTO.i){TUTO.shown=TUTO.i;TUTO.acc=0;TUTO.y0=S.yaw;TUTO.okT=0;el.hidden=false;el.classList.remove('ok');
       document.getElementById('tuT').innerHTML=st.t;document.getElementById('tuN').textContent=(TUTO.i+1)+' / '+TS.length;document.getElementById('tuB').style.width=(TUTO.i/TS.length*100)+'%'}
     if(TUTO.okT>0){TUTO.okT+=dt;if(TUTO.okT>0.9){TUTO.i++;if(TUTO.i>=TS.length){document.getElementById('tuT').textContent='Didacticiel terminé · à toi de jouer';document.getElementById('tuB').style.width='100%';el.classList.add('ok');setTimeout(()=>{el.hidden=true},2600)}}}
     else if(st.ok(dt)){TUTO.okT=0.001;el.classList.add('ok')}}}
  /* carte reçue : on prévient que la Holomap est utilisable, jusqu'à ce qu'il l'ouvre */
  if(S.hasMap&&!TUTO.mapSeen&&TUTO.i>=TUTO.steps.length){const el=document.getElementById('tuto');
    if(S.holo){TUTO.mapSeen=true;el.hidden=true}
    else if(TUTO.mapShown!==true){TUTO.mapShown=true;el.hidden=false;el.classList.add('ok');document.querySelector('#tuto small span').textContent='Nouveau';document.getElementById('tuN').textContent='';
      document.getElementById('tuT').innerHTML='Holomap reçue · appuie sur <kbd>E</kbd> pour voir le plan du pont';document.getElementById('tuB').style.width='100%'}}
  {const hm=document.getElementById('holomap');hm.hidden=!S.holo;
   if(S.holo){try{drawMap();drawDroid();drawFiles()}catch(err){console.warn('holomap',err)}  // une erreur d'affichage ne doit jamais bloquer la scène
    document.getElementById('hmState').textContent=document.getElementById('state').textContent;
     document.getElementById('hmAlt').textContent='Altitude '+(S.h*0.7).toFixed(1)+' m · vitesse '+Math.abs(S.v*0.7).toFixed(1)+' m/s'}}
  if(S.opened.back&&!S.alarmOff&&SND.bg.paused&&!S.bgOn){S.bgOn=true;SND.bg.play().catch(()=>{S.bgOn=false})}
  if(S.alarmOff&&!SND.bg.paused){SND.bg.volume=Math.max(0,SND.bg.volume-dt*0.35);if(SND.bg.volume<=0)SND.bg.pause()}  /* alarme coupée : le fond sonore s'éteint en fondu */
  {const dl=PORTS.some(P0=>P0.panel&&S.mis&&['turn','show'].includes(S.mp)&&S.portObj===P0&&P0.panel.userData.t<P0.panel.userData.dur);  /* son de téléchargement en boucle pendant la barre de progression */
   if(dl&&SND.dl.paused){SND.dl.currentTime=0;SND.dl.play().catch(()=>{})}else if(!dl&&!SND.dl.paused){SND.dl.pause()}}
  {const MP=PORTS.find(q=>q.kind==='map'),on=MP&&S.mis&&['turn','show'].includes(S.mp)&&S.portObj===MP;
   if(on&&!tblHolo)tblHolo=makeTableHolo();
   if(tblHolo){const u=tblHolo.mat.uniforms,tg=on?1:0;u.uO.value+=(tg-u.uO.value)*Math.min(1,dt*3);tblHolo.g.visible=u.uO.value>0.01;
     if(on)u.uP.value=Math.min(1,MP.panel.userData.t/MP.panel.userData.dur);u.uT.value=T;
     const fl=u.uO.value*(0.9+0.1*Math.random());u.uO.value=Math.max(0,u.uO.value);tblHolo.cone.material.opacity=0.07*fl;tblHolo.g.children[0].material.uniforms.uO.value=u.uO.value;tblHolo.g.position.y+=0}}
  for(const P0 of PORTS)if(P0.panel){const on=S.mis&&['turn','show'].includes(S.mp)&&S.portObj===P0;
    P0.panel.visible=on;
    if(on){updatePortPanel(P0.panel,dt);
      if(P0.panel.userData.t>P0.panel.userData.dur+1.2){const got={map:'Carte téléchargée',coords:'Coordonnées de vol du destroyer récupérées',ships:'Fichiers vaisseaux récupérés',doors:'Portes du milieu ouvertes',backdoors:'Portes du fond ouvertes',alarm:'Alarme coupée'}[P0.kind];if(P0.kind==='alarm')S.alarmOff=true;if(VOX[P0.kind]){VOX[P0.kind].currentTime=0;VOX[P0.kind].play().catch(()=>{})}if(P0.kind==='doors')S.opened.mid=true;if(P0.kind==='backdoors')S.opened.back=true;
        S['has_'+P0.kind]=true;if(P0.kind==='map')S.hasMap=true;hint(got);toggle('mis')}}  // transfert fini : données récupérées, il se déconnecte
    else P0.panel.userData.t=0}
  // libellés qui changent selon l'état
  {const t1=S.scan?'Arrêter la recherche':'Antenne',t2=!S.mis?(S.holo?'Fermer la Holomap':portInReach()?'Se connecter':'Holomap'):['arm','turn','show'].includes(S.mp)?'Se déconnecter':'Annuler la connexion';
   const a=btn.scan.firstChild,b=btn.mis.firstChild;if(a.textContent!==t1)a.textContent=t1;if(b.textContent!==t2)b.textContent=t2}
  renderer.render(scene,camera);
  requestAnimationFrame(tick);
}
function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.fov=w<600?50:38;camera.updateProjectionMatrix()}
addEventListener('resize',resize);resize();tick();
}

export class GpuResourceTracker{constructor(gl){this.gl=gl;this.buffers=new Map();this.textures=new Map();this.vaos=new Set();this.programs=new Set();this.shaders=new Set();this.queries=new Set();this.bufferBytes=0;this.textureBytes=0;}
trackBuffer(buf,byteLength=0){if(!buf)return buf;const prev=this.buffers.get(buf)||0;this.bufferBytes+=Math.max(0,byteLength)-prev;this.buffers.set(buf,Math.max(0,byteLength));return buf;}
createBuffer(byteLength=0){const buf=this.gl.createBuffer();return this.trackBuffer(buf,byteLength);}
deleteBuffer(buf){if(!buf)return;const prev=this.buffers.get(buf)||0;if(this.buffers.has(buf)){this.bufferBytes=Math.max(0,this.bufferBytes-prev);this.buffers.delete(buf);}
try{this.gl.deleteBuffer(buf);}catch{}}
trackTexture(tex,byteLength=0){if(!tex)return tex;const prev=this.textures.get(tex)||0;this.textureBytes+=Math.max(0,byteLength)-prev;this.textures.set(tex,Math.max(0,byteLength));return tex;}
createTexture(byteLength=0){const tex=this.gl.createTexture();return this.trackTexture(tex,byteLength);}
deleteTexture(tex){if(!tex)return;const prev=this.textures.get(tex)||0;if(this.textures.has(tex)){this.textureBytes=Math.max(0,this.textureBytes-prev);this.textures.delete(tex);}
try{this.gl.deleteTexture(tex);}catch{}}
createVertexArray(){const vao=this.gl.createVertexArray();if(vao)this.vaos.add(vao);return vao;}
deleteVertexArray(vao){if(!vao)return;this.vaos.delete(vao);try{this.gl.deleteVertexArray(vao);}catch{}}
createProgram(){const p=this.gl.createProgram();if(p)this.programs.add(p);return p;}
deleteProgram(p){if(!p)return;this.programs.delete(p);try{this.gl.deleteProgram(p);}catch{}}
createShader(type){const s=this.gl.createShader(type);if(s)this.shaders.add(s);return s;}
deleteShader(s){if(!s)return;this.shaders.delete(s);try{this.gl.deleteShader(s);}catch{}}
createQuery(){const q=this.gl.createQuery();if(q)this.queries.add(q);return q;}
deleteQuery(q){if(!q)return;this.queries.delete(q);try{this.gl.deleteQuery(q);}catch{}}
counts(){return{buffers:this.buffers.size,textures:this.textures.size,vaos:this.vaos.size,programs:this.programs.size,shaders:this.shaders.size,queries:this.queries.size,};}
estimatedVramMB({widthPx=0,heightPx=0,cssW=1120,cssH=800,msaaSamples=4,cartoGpuBytes=0,overlayBytes=null}={}){const backbufferBytes=widthPx>0&&heightPx>0?widthPx*heightPx*4*(1+Math.max(0,msaaSamples))+widthPx*heightPx*4:0;const actualOverlayBytes=overlayBytes!=null?overlayBytes:Math.max(0,cssW*cssH*8);const total=this.bufferBytes+this.textureBytes+Math.max(0,cartoGpuBytes)+backbufferBytes+actualOverlayBytes;return Number((total/1048576).toFixed(2));}
disposeAll(){const gl=this.gl;for(const buf of this.buffers.keys()){try{gl.deleteBuffer(buf);}catch{}}
for(const tex of this.textures.keys()){try{gl.deleteTexture(tex);}catch{}}
for(const vao of this.vaos){try{gl.deleteVertexArray(vao);}catch{}}
for(const prog of this.programs){try{gl.deleteProgram(prog);}catch{}}
for(const sh of this.shaders){try{gl.deleteShader(sh);}catch{}}
for(const q of this.queries){try{gl.deleteQuery(q);}catch{}}
this.buffers.clear();this.textures.clear();this.vaos.clear();this.programs.clear();this.shaders.clear();this.queries.clear();this.bufferBytes=0;this.textureBytes=0;}}

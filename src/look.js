// How the world is lit and finished: the sun and the sky, the shadows of the landscape, the haze on
// the far hills, and the passes that turn the raw picture into the one you see (contact shadows,
// glow, sunbeams, colour). The project view (CAD) uses none of this.
import * as THREE from 'three';

export const SUN = new THREE.Vector3(-0.62, -0.42, 0.62).normalize(); // towards the sun
const EXPOSURE = 0.72;
export const HANDY = matchMedia('(hover: none) and (pointer: coarse)').matches; // a phone or a tablet: less memory to spend
// From light to screen: bright things roll off gently instead of clipping, and lose a little colour.
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `vec3 CustomToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	color = mix( vec3( dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), color, 0.9 );
	return clamp( ( color * ( 2.51 * color + 0.03 ) ) / ( color * ( 2.43 * color + 0.59 ) + 0.14 ), 0.0, 1.0 );
}`);

// Until the landscape is there its shadow is a blank of the right kind: a graphics card refuses to
// draw with a shadow lookup that has no texture.
const blank = new THREE.DepthTexture(1, 1);
blank.compareFunction = THREE.LessEqualCompare;
blank.needsUpdate = true;

// Shared by every material that is drawn in the world.
export const uni = {
  uSun: { value: SUN }, uTime: { value: 0 },
  uLand: { value: blank }, uLandM: { value: new THREE.Matrix4() }, uLandOn: { value: 0 },
};

// The sky in a given direction, in linear light. The haze is this same colour, so the hills melt
// into the sky behind them whichever way you look.
export const SKY = /* glsl */`
uniform vec3 uSun;
vec3 skyAt(vec3 d) {
  float t = max(d.z, 0.0);
  vec3 c = mix(vec3(0.44, 0.68, 1.02), vec3(0.12, 0.36, 0.95), 1.0 - exp(-t * 3.2));
  c = mix(c, vec3(0.05, 0.19, 0.70), smoothstep(0.25, 1.0, t));
  float s = max(dot(d, uSun), 0.0);
  return c + vec3(1.0, 0.64, 0.26) * (pow(s, 5.0) * 0.17 + pow(s, 40.0) * 0.34) + vec3(1.0, 0.9, 0.7) * pow(s, 400.0) * 0.6;
}`;

// ---------------------------------------------------------------- materials
// Every lit material also asks the still shadow of the landscape, and fades into the haze.
export const LAND = /* glsl */`
#define LAND_SOFT 0.0011
varying vec3 vLandPos;
uniform highp sampler2DShadow uLand;
uniform mat4 uLandM;
uniform float uLandOn;
${SKY}
vec3 haze(vec3 c, vec3 far) {
  float len = length(far);
  return mix(c, skyAt(vec3(far.xy / len, max(far.z / len, 0.0) * 0.5 + 0.02)), 1.0 - exp(-pow(max(len - 420.0, 0.0) / 1950.0, 1.5)));
}
float landShade(vec3 n) {
  if (uLandOn < 0.5) return 1.0;
  vec3 q = (uLandM * vec4(vLandPos + n * 1.6, 1.0)).xyz;
  if (any(lessThan(q, vec3(0.001))) || any(greaterThan(q, vec3(0.999)))) return 1.0;
  if (uLandOn > 1.5) return texture(uLand, q); // the light mode: one look is enough
  float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832, s = 0.0;
  mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a)) * LAND_SOFT;
  s += texture(uLand, vec3(q.xy + r * vec2(0.92, 0.12), q.z)) + texture(uLand, vec3(q.xy + r * vec2(-0.33, 0.78), q.z));
  s += texture(uLand, vec3(q.xy + r * vec2(-0.52, -0.55), q.z)) + texture(uLand, vec3(q.xy + r * vec2(0.22, -0.31), q.z));
  s += texture(uLand, vec3(q.xy, q.z));
  return s * 0.2;
}`;
const LIGHTS = () => THREE.ShaderChunk.lights_fragment_begin.replace(
  /(directLight\.color \*= [^\n]*directionalShadowMap[^\n]*\n)/, '$1\t\tif ( UNROLLED_LOOP_INDEX == 0 ) directLight.color *= landShade( inverseTransformDirection( normal, viewMatrix ) );\n');

let main = null; // the renderer of the world: icons and small pictures are drawn by others
export function sunlit(shader, renderer) {
  if (renderer !== main) return;
  Object.assign(shader.uniforms, uni);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLandPos;')
    .replace('#include <project_vertex>', `#include <project_vertex>
	vec4 landP = vec4(transformed, 1.0);
	#ifdef USE_INSTANCING
	landP = instanceMatrix * landP;
	#endif
	vLandPos = (modelMatrix * landP).xyz;`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${LAND}`)
    .replace('#include <lights_fragment_begin>', LIGHTS())
    .replace('#include <tonemapping_fragment>', `#ifdef USE_FOG
	gl_FragColor.rgb = haze(gl_FragColor.rgb, vLandPos - cameraPosition);
	#endif
	#include <tonemapping_fragment>`)
    .replace('#include <fog_fragment>', '');
}
for (const M of [THREE.MeshStandardMaterial, THREE.MeshLambertMaterial]) M.prototype.onBeforeCompile = sunlit;

// Leaves and grass move in the wind: the higher above their root, the more.
export function windy(material, { sway = 0.6, root = false, glow = 0 } = {}) {
  material.onBeforeCompile = (shader, renderer) => {
    sunlit(shader, renderer);
    if (renderer !== main) return;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	{ vec3 at = (modelMatrix * ${root ? 'instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)' : 'vec4(position, 1.0)'}).xyz; float k = ${root ? `position.z * ${(sway / 10).toFixed(3)}` : sway.toFixed(2)};
	transformed.xy += vec2(sin(uTime * 1.7 + at.x * 0.043 + at.y * 0.031) + 0.5 * sin(uTime * 3.9 + at.y * 0.11 + at.z * 0.09), cos(uTime * 1.3 + at.y * 0.05 + at.z * 0.06)) * k; }`);
    // blades of grass are lit like the ground they stand on, whichever side you see
    if (root) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    // light comes through a leaf from behind
    if (glow) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	#if NUM_DIR_LIGHTS > 0
	{ vec3 up = inverseTransformDirection(normal, viewMatrix), eye = normalize(vLandPos - cameraPosition);
	reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.05, 1.0, 0.5) * directionalLights[0].color * RECIPROCAL_PI * ${glow.toFixed(2)} * (0.45 + 0.9 * pow(max(dot(eye, uSun), 0.0), 3.0)) * max(0.25, 1.0 - max(dot(up, uSun), 0.0) * 2.0); }
	#endif`);
  };
  material.customProgramCacheKey = () => `windy${sway}${root}${glow}`;
  return material;
}

// Something for shiny plastic and metal to mirror: the sky above, the meadow below.
export function mirror(renderer) {
  const sc = new THREE.Scene(), dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: { uSun: uni.uSun },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; ${SKY}
      void main(){ vec3 n = normalize(d); float up = smoothstep(-0.06, 0.05, n.z), sun = pow(max(dot(n, uSun), 0.0), 60.0);
        vec3 cloud = vec3(1.5) * smoothstep(0.55, 0.8, sin(n.x * 5.0 + 1.0) * sin(n.y * 4.0 + 2.0) * 0.5 + 0.5) * smoothstep(0.1, 0.5, n.z);
        gl_FragColor = vec4(mix(vec3(0.10, 0.17, 0.05), skyAt(n) + cloud + vec3(5.0, 4.4, 3.4) * sun, up), 1.0); }`,
  }));
  sc.add(dome);
  const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(sc, 0.01, 0.1, 100).texture;
  p.dispose(); dome.geometry.dispose(); dome.material.dispose();
  return t;
}

// ---------------------------------------------------------------- finishing
const QUAD = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform vec4 cam; // near, far, tan(fov/2) * aspect, tan(fov/2)
float dist(vec2 uv){ return cam.x * cam.y / (cam.y - textureLod(tDepth, uv, 0.0).x * (cam.y - cam.x)); }
vec3 at(vec2 uv, float z){ return vec3((uv * 2.0 - 1.0) * cam.zw * z, -z); }`;
const NOISE = 'float grain(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }';

export class Finish {
  constructor(renderer) {
    this.r = renderer;
    main = renderer;
    this.level = 2;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
      .setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2)));
    this.quad.frustumCulled = false;
    const mat = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, { value: v }])), vertexShader: QUAD, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false });
    // contact shadows: how much of the space right around a point is taken by something else
    this.ao = mat({ tDepth: null, cam: new THREE.Vector4(), px: new THREE.Vector2(), radius: 11, k: 1 }, `varying vec2 vUv; uniform vec2 px; uniform float radius, k; ${DEPTH} ${NOISE}
      void main(){
        float z = dist(vUv);
        if (z > 1100.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
        vec3 p = at(vUv, z);
        float l = dist(vUv - vec2(px.x, 0.0)), r = dist(vUv + vec2(px.x, 0.0)), b = dist(vUv - vec2(0.0, px.y)), t = dist(vUv + vec2(0.0, px.y));
        vec3 dx = abs(l - z) < abs(r - z) ? p - at(vUv - vec2(px.x, 0.0), l) : at(vUv + vec2(px.x, 0.0), r) - p;
        vec3 dy = abs(b - z) < abs(t - z) ? p - at(vUv - vec2(0.0, px.y), b) : at(vUv + vec2(0.0, px.y), t) - p;
        vec3 n = normalize(cross(dx, dy));
        float a0 = grain(gl_FragCoord.xy) * 6.2832, sum = 0.0, R = radius, reach = min(R / (z * cam.w) * 0.5, 0.22);
        for (int i = 0; i < TAPS; i++) {
          float u = (float(i) + 0.5) / float(TAPS), a = a0 + u * 6.2832 * 3.0;
          vec2 q = vUv + vec2(cos(a) * cam.w / cam.z, sin(a)) * reach * u;
          vec3 v = at(q, dist(q)) - p;
          float vv = dot(v, v), f = max(R * R - vv, 0.0) / (R * R);
          sum += f * f * f * max((dot(v, n) - 0.12 - z * 0.0012) / (sqrt(vv) + 0.4), 0.0);
        }
        float ao = clamp(1.0 - sum / float(TAPS) * 3.4 * k, 0.0, 1.0);
        gl_FragColor = vec4(mix(ao, 1.0, smoothstep(500.0, 1000.0, z)), z, 0.0, 1.0);
      }`);
    this.ao.defines = { TAPS: 14 };
    this.blur = mat({ t: null, dir: new THREE.Vector2() }, `varying vec2 vUv; uniform sampler2D t; uniform vec2 dir;
      void main(){ vec2 c = texture2D(t, vUv).xy; float s = c.x, w = 1.0;
        for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec2 q = textureLod(t, vUv + dir * float(i), 0.0).xy; float g = (1.0 - abs(float(i)) * 0.2) * max(0.0, 1.0 - abs(q.y - c.y) / (0.6 + c.y * 0.012)); s += q.x * g; w += g; }
        gl_FragColor = vec4(s / w, c.y, 0.0, 1.0); }`);
    // glow: what is brighter than white spreads over its surroundings
    this.down = mat({ t: null, px: new THREE.Vector2(), first: 0 }, `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first;
      vec3 g(vec2 o){ vec3 c = clamp(texture2D(t, vUv + o * px).rgb, 0.0, 24.0); if (first < 0.5) return c; float m = max(c.r, max(c.g, c.b)); return c * smoothstep(1.05, 2.2, m) / (1.0 + m * 0.08); }
      void main(){ gl_FragColor = vec4(g(vec2(0.0)) * 0.2 + (g(vec2(1.0, 1.0)) + g(vec2(-1.0, 1.0)) + g(vec2(1.0, -1.0)) + g(vec2(-1.0, -1.0))) * 0.125 + (g(vec2(1.8, 0.0)) + g(vec2(-1.8, 0.0)) + g(vec2(0.0, 1.8)) + g(vec2(0.0, -1.8))) * 0.075, 1.0); }`);
    this.up = mat({ t: null, px: new THREE.Vector2() }, `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; vec3 g(float x, float y){ return texture2D(t, vUv + vec2(x, y) * px).rgb; }
      void main(){ gl_FragColor = vec4((g(1.0, 1.0) + g(-1.0, 1.0) + g(1.0, -1.0) + g(-1.0, -1.0)) * 0.18 + g(0.0, 0.0) * 0.28, 1.0); }`);
    this.up.blending = THREE.AdditiveBlending;
    // sunbeams: the open sky around the sun, smeared away from it
    this.rays = mat({ tDepth: null, sun: new THREE.Vector2(), aspect: 1 }, `varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 sun; uniform float aspect; ${NOISE}
      void main(){ vec2 d = (sun - vUv) / 28.0 * 0.85, q = vUv + d * grain(gl_FragCoord.xy); float s = 0.0, w = 1.0;
        for (int i = 0; i < 28; i++) { vec2 o = (q - sun) * vec2(aspect, 1.0); s += step(0.99999, textureLod(tDepth, clamp(q, 0.0, 1.0), 0.0).x) * exp(-dot(o, o) * 9.0) * w; w *= 0.965; q += d; }
        gl_FragColor = vec4(vec3(s / 28.0), 1.0); }`);
    this.mix = mat({ t: null, tDepth: null, cam: new THREE.Vector4(), tAo: null, tGlow: null, tRays: null, aoPx: new THREE.Vector2(), beams: 0, contact: 1, exposure: EXPOSURE }, `varying vec2 vUv;
      uniform sampler2D t, tAo, tGlow, tRays; uniform vec2 aoPx; uniform float beams, contact, exposure; ${DEPTH} ${NOISE}
      ${THREE.ShaderChunk.tonemapping_pars_fragment.replace('uniform float toneMappingExposure;', '#define toneMappingExposure exposure')}
      float shade(){ float z = dist(vUv), s = 0.0001, w = 0.0001; vec2 f = floor(vUv / aoPx - 0.5);
        for (int i = 0; i < 4; i++) { vec2 q = (f + 0.5 + vec2(i & 1, i >> 1)) * aoPx, a = textureLod(tAo, q, 0.0).xy, d = 1.0 - min(abs(vUv - q) / aoPx, 1.0); float g = (d.x * d.y + 0.02) / (0.02 + abs(a.y - z) / (0.3 + z * 0.01)); s += a.x * g; w += g; }
        return s / w; }
      void main(){
        vec3 c = max(texture2D(t, vUv).rgb, vec3(0.0)); // never let a broken pixel through
        if (contact > 0.0) { float a = shade(); c *= mix(vec3(1.0), mix(vec3(0.05, 0.06, 0.10), vec3(1.0), a), contact); }
        c += texture2D(tGlow, vUv).rgb * 0.17;
        if (beams > 0.0) c += vec3(1.0, 0.84, 0.58) * texture2D(tRays, vUv).r * beams;
        c = CustomToneMapping(c);
        vec2 e = vUv - 0.5; c *= 1.0 - dot(e, e) * 0.32;
        c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
        gl_FragColor = vec4(c + (grain(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
      }`);
    this.mix.glslVersion = null;
  }

  // The passes are sized on what is really drawn, so they get cheaper when the picture gets coarser.
  resize() {
    const v = this.r.getDrawingBufferSize(new THREE.Vector2()), w = Math.max(2, v.x), h = Math.max(2, v.y);
    if (this.w === w && this.h === h && this.made === this.level) return;
    this.dispose();
    Object.assign(this, { w, h, made: this.level });
    if (!this.level) return;
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.color = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.level > 1 ? 4 : 2, depthTexture });
    const small = (k, filter = THREE.LinearFilter) => new THREE.WebGLRenderTarget(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)), { type: THREE.HalfFloatType, depthBuffer: false, minFilter: filter, magFilter: filter });
    this.ao1 = small(2, THREE.NearestFilter); this.ao2 = small(2, THREE.NearestFilter);
    this.glow = [4, 8, 16, 32, 64].map((k) => small(k));
    if (this.level > 1) this.beam = small(4);
    // a graphics card that cannot draw this way gets the plain picture instead of a black one
    const gl = this.r.getContext();
    this.r.setRenderTarget(this.color);
    const whole = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE || gl.isContextLost();
    this.r.setRenderTarget(null);
    if (!whole) { this.plain = true; this.level = 0; this.dispose(); return; }
    this.ao.defines.TAPS = this.level > 1 ? 14 : 8; this.ao.needsUpdate = true;
  }
  dispose() {
    this.color?.depthTexture.dispose();
    for (const t of [this.color, this.ao1, this.ao2, this.beam, ...(this.glow || [])]) t?.dispose();
    this.color = this.ao1 = this.ao2 = this.beam = this.glow = null;
  }

  pass(mat, target, clear = false) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.autoClear = clear;
    this.r.render(this.quad, this.cam);
  }

  render(scene, camera, over) {
    const r = this.r, u = (m, o) => { for (const k in o) { const v = m.uniforms[k]; if (v.value?.copy && !v.value.isTexture) v.value.copy(o[k]); else v.value = o[k]; } return m; };
    this.resize();
    if (!this.level) { // straight to the screen
      r.toneMapping = THREE.CustomToneMapping; r.toneMappingExposure = EXPOSURE;
      r.render(scene, camera);
      over?.();
      return;
    }
    r.toneMapping = THREE.NoToneMapping;
    r.setRenderTarget(this.color); r.autoClear = true; r.render(scene, camera);
    const auto = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    const tan = Math.tan((camera.fov * Math.PI) / 360), cam = new THREE.Vector4(camera.near, camera.far, tan * camera.aspect, tan), tDepth = this.color.depthTexture;
    const px = (t, k = 1) => new THREE.Vector2(k / t.width, k / t.height);
    this.pass(u(this.ao, { tDepth, cam, px: px(this.ao1) }), this.ao1);
    this.pass(u(this.blur, { t: this.ao1.texture, dir: new THREE.Vector2(1 / this.ao1.width, 0) }), this.ao2);
    this.pass(u(this.blur, { t: this.ao2.texture, dir: new THREE.Vector2(0, 1 / this.ao1.height) }), this.ao1);
    const g = this.glow;
    g.forEach((t, i) => this.pass(u(this.down, { t: i ? g[i - 1].texture : this.color.texture, px: i ? px(g[i - 1]) : px(this.color, 2), first: i ? 0 : 1 }), t));
    for (let i = g.length - 1; i > 0; i--) this.pass(u(this.up, { t: g[i].texture, px: px(g[i]) }), g[i - 1]);
    // the sun, if it is in front of you
    let beams = 0;
    if (this.beam) {
      const s = SUN.clone().multiplyScalar(1000).add(camera.position), front = SUN.dot(camera.getWorldDirection(new THREE.Vector3()));
      if (front > 0.25) {
        s.project(camera);
        beams = Math.min(1, (front - 0.25) * 2.2) * 0.42;
        this.pass(u(this.rays, { tDepth, sun: new THREE.Vector2(s.x / 2 + 0.5, s.y / 2 + 0.5), aspect: camera.aspect }), this.beam);
      }
    }
    this.pass(u(this.mix, { t: this.color.texture, tDepth, cam, tAo: this.ao1.texture, aoPx: px(this.ao1), tGlow: g[0].texture, tRays: this.beam?.texture || null, beams }), null, true);
    r.shadowMap.autoUpdate = auto;
    if (over) { r.toneMapping = THREE.CustomToneMapping; r.toneMappingExposure = EXPOSURE; r.autoClear = false; r.clearDepth(); over(); }
    r.autoClear = true;
  }
}

// The shadow of hills and trees never moves: it is drawn once, very finely, and only looked up after.
export function stillShadow(renderer, list, centre, half, size = HANDY ? 2048 : 4096) {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const t = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, generateMipmaps: false, format: THREE.RedFormat }); // only the depth counts
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, half * 4);
  cam.up.set(0, 0, 1); cam.position.copy(SUN).multiplyScalar(half * 2).add(centre); cam.lookAt(centre); cam.updateMatrixWorld();
  const sc = new THREE.Scene(), back = [];
  for (const [mesh, mat] of list) { back.push([mesh, mesh.parent, mesh.material, mesh.frustumCulled]); mesh.material = mat; mesh.frustumCulled = false; sc.add(mesh); }
  const was = [renderer.getRenderTarget(), renderer.shadowMap.enabled];
  renderer.shadowMap.enabled = false;
  renderer.setRenderTarget(t); renderer.clear(); renderer.render(sc, cam);
  renderer.setRenderTarget(was[0]); renderer.shadowMap.enabled = was[1];
  for (const [mesh, parent, mat, cull] of back) { mesh.material = mat; mesh.frustumCulled = cull; parent.add(mesh); }
  uni.uLand.value.dispose?.();
  uni.uLand.value = depth;
  uni.uLandM.value.makeTranslation(0.5, 0.5, 0.5).scale(new THREE.Vector3(0.5, 0.5, 0.5)).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
  return t;
}

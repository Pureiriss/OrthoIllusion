/**
 * 自定义 GLSL 着色器集合（不使用任何实时阴影或灯光对象）。
 * 包含三类材质：
 * 1. 方块：按世界法线分面赋色 + 局部/屏幕渐变；
 * 2. 角色：半兰伯特分层 + Fresnel 边缘光；
 * 3. 接缝发光：横向高斯衰减 + 纵向淡出 + 脉冲。
 */
import * as THREE from 'three';

/** 方块六面调色板：top/left/right 对应 +Y/+Z/+X 面，back* 对应 -X/-Z，bottom 为 -Y */
export interface MonumentFacePalette {
  top: number;
  left: number;
  right: number;
  backLeft: number;
  backRight: number;
  bottom: number;
  /** 侧面/顶面渐变混合使用的色调 */
  gradientTint: number;
}

/** 内置调色板：普通、起点、终点、装饰、机关、轮轴把手 */
export const BLOCK_PALETTES = {
  normal: {
    top: 0xfbf3ea,
    left: 0xe6cec3,
    right: 0xc8a79f,
    backLeft: 0xd9bfb5,
    backRight: 0xb8968f,
    bottom: 0x9b7e78,
    gradientTint: 0xd6b0a6,
  },
  start: {
    top: 0xdcf0e6,
    left: 0xafd7c5,
    right: 0x87b7a5,
    backLeft: 0x9ec8b6,
    backRight: 0x77a695,
    bottom: 0x628c7d,
    gradientTint: 0x94c2b0,
  },
  goal: {
    top: 0xfde6d6,
    left: 0xf3b8a0,
    right: 0xd38b79,
    backLeft: 0xe6a38d,
    backRight: 0xc27b6b,
    bottom: 0xa16457,
    gradientTint: 0xe39b86,
  },
  decorative: {
    top: 0xe9eef2,
    left: 0xcbd6df,
    right: 0xaab9c7,
    backLeft: 0xbcc8d4,
    backRight: 0x98a8b7,
    bottom: 0x7f8f9e,
    gradientTint: 0xb2c1cf,
  },
  mechanism: {
    top: 0xe6f1f8,
    left: 0xb9d3e6,
    right: 0x8aacc7,
    backLeft: 0xa4c2d8,
    backRight: 0x799bb6,
    bottom: 0x62829c,
    gradientTint: 0x91b4cf,
  },
  handle: {
    top: 0x7f9db5,
    left: 0x5c7c94,
    right: 0x456178,
    backLeft: 0x506e85,
    backRight: 0x3b556b,
    bottom: 0x2f4558,
    gradientTint: 0x3f5b72,
  },
} as const satisfies Record<string, MonumentFacePalette>;

/**
 * 方块顶点着色器：输出世界空间法线与局部坐标。
 * 使用 mat3(modelMatrix) 变换法线：机关只做 90° 整数旋转，无缩放/非均匀变换。
 */
const MONUMENT_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * 方块片元着色器：替代灯光/阴影的风格化明暗。
 * - 用世界法线正负分量把 6 个面分别映射到调色板；
 * - 侧面沿局部高度渐变，顶面沿屏幕垂直坐标渐变：
 *   这样两块方块在错位接缝处无论深度差多少，左右两侧的颜色都能连续衔接。
 */
const MONUMENT_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uLeftColor;
  uniform vec3 uRightColor;
  uniform vec3 uBackLeftColor;
  uniform vec3 uBackRightColor;
  uniform vec3 uBottomColor;
  uniform vec3 uGradientTint;
  uniform vec2 uResolution;

  varying vec3 vWorldNormal;
  varying vec3 vLocalPos;

  void main() {
    vec3 n = normalize(vWorldNormal);
    vec3 wPos = max(n, vec3(0.0));
    vec3 wNeg = max(-n, vec3(0.0));

    // 根据世界法线方向赋予顶/左/右及背面柔和纯正的风格化色块（零实时阴影）
    vec3 faceColor =
      wPos.y * uTopColor +
      wPos.z * uLeftColor +
      wPos.x * uRightColor +
      wNeg.x * uBackLeftColor +
      wNeg.z * uBackRightColor +
      wNeg.y * uBottomColor;

    // 侧面沿局部高度渐变（localGrad），顶面/底面沿屏幕垂直坐标渐变（screenGrad）
    // sideWeight：侧面为 1，顶/底面为 0，用于在两种渐变间插值
    float localGrad = clamp(vLocalPos.y + 0.5, 0.0, 1.0);
    float screenGrad = clamp(gl_FragCoord.y / max(uResolution.y, 1.0), 0.0, 1.0);
    float sideWeight = clamp(1.0 - wPos.y - wNeg.y, 0.0, 1.0);
    float gradStrength = mix(0.11 * (1.0 - screenGrad), 0.18 * (1.0 - localGrad), sideWeight);

    // 渐变强度向下增大：底部更偏 gradientTint、顶部更接近原面色
    vec3 finalColor = mix(faceColor, uGradientTint, gradStrength);
    gl_FragColor = vec4(finalColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 创建方块材质。
 * polygonOffset 用于在方块与描边共面时轻微推开深度，避免 z-fighting。
 * sharedResolution 为共享引用，窗口缩放时直接更新即可影响所有方块。
 */
export function createMonumentBlockMaterial(
  palette: MonumentFacePalette,
  sharedResolution: THREE.Vector2
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: MONUMENT_VERTEX_SHADER,
    fragmentShader: MONUMENT_FRAGMENT_SHADER,
    uniforms: {
      uTopColor: { value: new THREE.Color(palette.top) },
      uLeftColor: { value: new THREE.Color(palette.left) },
      uRightColor: { value: new THREE.Color(palette.right) },
      uBackLeftColor: { value: new THREE.Color(palette.backLeft) },
      uBackRightColor: { value: new THREE.Color(palette.backRight) },
      uBottomColor: { value: new THREE.Color(palette.bottom) },
      uGradientTint: { value: new THREE.Color(palette.gradientTint) },
      uResolution: { value: sharedResolution },
    },
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

/** 角色顶点着色器：传递世界法线与世界空间观察方向（相机位置 - 顶点） */
const CHARACTER_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

/**
 * 角色片元着色器：
 * - 固定方向光 + 半兰伯特，经 smoothstep 形成柔和的两段色；
 * - Fresnel 项在轮廓处混入边缘光，使角色在浅色背景上更清晰。
 */
const CHARACTER_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uLitColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;

  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(vViewDir);
    vec3 lightDir = normalize(vec3(0.45, 0.85, 0.35));

    float halfLambert = dot(n, lightDir) * 0.5 + 0.5;
    float band = smoothstep(0.25, 0.85, halfLambert);
    vec3 base = mix(uShadowColor, uLitColor, band);

    float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.5);
    vec3 finalColor = mix(base, uRimColor, fresnel * 0.25);

    gl_FragColor = vec4(finalColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** 创建角色着色材质：litHex 受光色、shadowHex 背光色、rimHex 轮廓光色 */
export function createCharacterShaderMaterial(
  litHex: number,
  shadowHex: number,
  rimHex = 0xffffff
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CHARACTER_VERTEX_SHADER,
    fragmentShader: CHARACTER_FRAGMENT_SHADER,
    uniforms: {
      uLitColor: { value: new THREE.Color(litHex) },
      uShadowColor: { value: new THREE.Color(shadowHex) },
      uRimColor: { value: new THREE.Color(rimHex) },
    },
  });
}

/** 接缝发光平面顶点着色器：直接传递 UV 供片元做高斯条带衰减 */
const SEAM_GLOW_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * 接缝发光片元着色器。
 * - vUv.x 横向：以 0.5 为中心的高斯条带（中部最亮、两侧衰减）；
 * - vUv.y 纵向：sin 曲线使两端收尖；
 * - 基础微光 + sin 呼吸 + uPulse 脉冲共同决定透明度。
 */
const SEAM_GLOW_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPulse;
  uniform float uOpacity;
  uniform vec3 uGlowColor;
  uniform vec3 uCoreColor;

  varying vec2 vUv;

  void main() {
    float crossDist = (vUv.x - 0.5) * 2.0;
    float widthFalloff = exp(-crossDist * crossDist * 5.2);
    float lengthFade = pow(sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265), 0.7);

    float coreMask = exp(-crossDist * crossDist * 16.0);
    float shimmer = 0.26 + 0.08 * sin(uTime * 2.8);
    float strength = (shimmer + uPulse * 0.72) * widthFalloff * lengthFade * uOpacity;

    vec3 color = mix(uGlowColor, uCoreColor, coreMask);
    gl_FragColor = vec4(color, clamp(strength, 0.0, 0.92));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 创建接缝发光材质。
 * 透明且关闭深度写入，renderOrder 由 SeamGlowVisualizer 设置为 4。
 */
export function createSeamGlowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SEAM_GLOW_VERTEX_SHADER,
    fragmentShader: SEAM_GLOW_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uOpacity: { value: 0 },
      uGlowColor: { value: new THREE.Color(0x52c4cc) },
      uCoreColor: { value: new THREE.Color(0xfff9e6) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

import * as THREE from "three";
import type { AssetRegistry } from "../assets/registry.js";
import type { LayerAnchor, LayerSpec, SceneSpec } from "../schema/types.js";
import { evaluateAnimations } from "./animation.js";
import { clamp } from "./easing.js";

/**
 * Computes the local mesh offset inside a pivotGroup so that the requested
 * anchor point sits exactly at the pivotGroup's local origin (0, 0, 0).
 *
 * Example: for "bottom_center", the mesh center is shifted UP by +height/2,
 * so the bottom edge of the plane rests at y = 0. Scaling or rotating the
 * pivotGroup therefore keeps the bottom edge locked with zero anchor drift.
 */
export function computeAnchorLocalOffset(
  anchor: LayerAnchor,
  width: number,
  height: number,
): { x: number; y: number } {
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  switch (anchor) {
    case "center":
      return { x: 0, y: 0 };
    case "top_left":
      return { x: halfW, y: -halfH };
    case "top_center":
      return { x: 0, y: -halfH };
    case "top_right":
      return { x: -halfW, y: -halfH };
    case "center_left":
      return { x: halfW, y: 0 };
    case "center_right":
      return { x: -halfW, y: 0 };
    case "bottom_left":
      return { x: halfW, y: halfH };
    case "bottom_center":
      return { x: 0, y: halfH };
    case "bottom_right":
      return { x: -halfW, y: halfH };
  }
}

/**
 * Computes the exact visible frustum plane width and height at a given world Z
 * for a PerspectiveCamera, eliminating unintended perspective scale mismatch
 * for full-frame 2.5D background/atmospheric layers.
 */
export function computeVisiblePlaneDimensionsAtDepth(
  fovDeg: number,
  aspect: number,
  cameraZ: number,
  layerZ: number,
): { width: number; height: number } {
  const distance = Math.max(0.1, Math.abs(cameraZ - layerZ));
  const vFovRad = (fovDeg * Math.PI) / 180;
  const height = 2 * Math.tan(vFovRad / 2) * distance;
  const width = height * aspect;
  return { width, height };
}

export interface TextureResult {
  texture: THREE.Texture;
  width: number;
  height: number;
  isFallback: boolean;
}

export interface TextureProvider {
  loadVisualTexture(
    assetId: string | undefined,
    fallbackColor: string,
    label: string,
  ): Promise<TextureResult> | TextureResult;
  createTextTexture(
    text: string,
    color: string,
    maxWidth?: number,
  ): TextureResult;
}

function parseHexToRgba(hex: string, alpha: number = 255): [number, number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16);
    const g = Number.parseInt(clean[1]! + clean[1]!, 16);
    const b = Number.parseInt(clean[2]! + clean[2]!, 16);
    return [r, g, b, alpha];
  }
  if (clean.length === 6 || clean.length === 8) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : alpha;
    return [r, g, b, a];
  }
  return [42, 53, 80, alpha];
}

/**
 * Generates a deterministic 4x4 RGBA DataTexture with subtle checkerboard contrast
 * so missing textures remain visually distinguishable and safe in both Node and WebGL.
 */
export function createDeterministicFallbackTexture(hexColor: string): THREE.DataTexture {
  const [r, g, b, a] = parseHexToRgba(hexColor);
  const size = 4;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const checker = (x + y) % 2 === 0 ? 1 : 0.88;
      data[idx] = Math.round(r * checker);
      data[idx + 1] = Math.round(g * checker);
      data[idx + 2] = Math.round(b * checker);
      data[idx + 3] = a;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Default procedural texture provider safe in headless Node tests AND browsers.
 * Phase 3 browser harness can supply a browser-backed TextureProvider using Image/Canvas/SVG.
 */
export function createProceduralTextureProvider(registry: AssetRegistry): TextureProvider {
  return {
    loadVisualTexture(assetId, fallbackColor) {
      if (!assetId) {
        return {
          texture: createDeterministicFallbackTexture(fallbackColor),
          width: 512,
          height: 512,
          isFallback: true,
        };
      }
      const resolved = registry.resolveVisual(assetId);
      const color = resolved.fallback?.color ?? resolved.asset?.fallbackColor ?? fallbackColor;
      return {
        texture: createDeterministicFallbackTexture(color),
        width: resolved.asset?.width ?? 512,
        height: resolved.asset?.height ?? 512,
        isFallback: resolved.isFallback,
      };
    },

    createTextTexture(text, color) {
      // Browser environment: draw crisp 2D canvas text
      if (typeof document !== "undefined" && typeof document.createElement === "function") {
        const canvas = document.createElement("canvas");
        canvas.width = 1024;
        canvas.height = 256;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.font = "bold 76px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 10;
          ctx.strokeStyle = "rgba(10, 14, 24, 0.85)";
          ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
          ctx.fillStyle = color;
          ctx.fillText(text, canvas.width / 2, canvas.height / 2);
          const tex = new THREE.CanvasTexture(canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
          return { texture: tex, width: canvas.width, height: canvas.height, isFallback: false };
        }
      }

      // Node fallback: deterministic DataTexture representing text banner aspect
      return {
        texture: createDeterministicFallbackTexture(color),
        width: 1024,
        height: 256,
        isFallback: false,
      };
    },
  };
}

export interface Layer25DNode {
  readonly spec: LayerSpec;
  readonly pivotGroup: THREE.Group;
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly planeWidth: number;
  readonly planeHeight: number;
  readonly baseZ: number;
  readonly phaseSeed: number;
  readonly isFallback: boolean;
}

export interface Layer25DSystem {
  readonly rootGroup: THREE.Group;
  readonly nodesById: Map<string, Layer25DNode>;
  readonly orderedNodes: Layer25DNode[];
  update(timeSec: number, sceneDurationSec: number): void;
  dispose(): void;
}

const Z_FIGHTING_EPSILON = 0.002;

function computeDefaultLayerPlaneSize(
  layer: LayerSpec,
  texW: number,
  texH: number,
  fovDeg: number,
  aspect: number,
  cameraZ: number,
): { width: number; height: number } {
  const texAspect = texW > 0 && texH > 0 ? texW / texH : 1;

  if (layer.kind === "background" || layer.kind === "atmosphere") {
    // Generous overscan covers lateral pans, parallax, and whip_pan without exposing edges
    const frustum = computeVisiblePlaneDimensionsAtDepth(fovDeg, aspect, cameraZ, layer.depth);
    return { width: frustum.width * 2.1, height: frustum.height * 1.45 };
  }

  if (layer.kind === "text") {
    const height = 0.44;
    return { width: height * texAspect, height };
  }

  // Standard 2.5D cutout sizing preserving texture aspect ratio
  const baseHeight =
    layer.kind === "midground" ? 2.6 : layer.kind === "character" ? 2.4 : 1.4;
  return { width: baseHeight * texAspect, height: baseHeight };
}

export async function buildLayer25DSystem(options: {
  sceneSpec: SceneSpec;
  assets: AssetRegistry;
  textureProvider: TextureProvider;
  fovDeg: number;
  aspect: number;
  cameraStartZ: number;
  textColor: string;
  fallbackBgColor: string;
  phaseSeedForLayer: (layerId: string) => number;
}): Promise<Layer25DSystem> {
  const {
    sceneSpec,
    assets,
    textureProvider,
    fovDeg,
    aspect,
    cameraStartZ,
    textColor,
    fallbackBgColor,
    phaseSeedForLayer,
  } = options;

  const rootGroup = new THREE.Group();
  rootGroup.name = `layers25d:${sceneSpec.id}`;

  const nodesById = new Map<string, Layer25DNode>();
  const specById = new Map<string, LayerSpec>();
  for (const layer of sceneSpec.layers) {
    specById.set(layer.id, layer);
  }

  // Topological order so parents are always built and updated before children
  const orderedSpecs: LayerSpec[] = [];
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    const spec = specById.get(id);
    if (!spec) return;
    if (spec.parentId && specById.has(spec.parentId)) {
      visit(spec.parentId);
    }
    visited.add(id);
    orderedSpecs.push(spec);
  };
  for (const layer of sceneSpec.layers) {
    visit(layer.id);
  }

  // Sort order index by depth (far -> near) for deterministic z-fighting separation & renderOrder
  const depthRankById = new Map<string, number>();
  [...orderedSpecs]
    .sort((a, b) => a.depth - b.depth)
    .forEach((layer, idx) => depthRankById.set(layer.id, idx));

  const orderedNodes: Layer25DNode[] = [];

  for (const layer of orderedSpecs) {
    let resolvedVisualId = layer.assetId;
    if (!resolvedVisualId && layer.characterId) {
      const charRes = assets.resolveCharacter(layer.characterId);
      const requestedVariant = layer.variant
        ? charRes.asset?.variants.find((v) => v.id === layer.variant)
        : charRes.asset?.variants[0];
      resolvedVisualId = requestedVariant?.assetId ?? charRes.asset?.variants[0]?.assetId;
    }

    const texResult =
      layer.kind === "text"
        ? textureProvider.createTextTexture(layer.text ?? layer.id, textColor)
        : await textureProvider.loadVisualTexture(resolvedVisualId, fallbackBgColor, layer.id);

    const { width: planeWidth, height: planeHeight } = computeDefaultLayerPlaneSize(
      layer,
      texResult.width,
      texResult.height,
      fovDeg,
      aspect,
      cameraStartZ,
    );

    const geometry = new THREE.PlaneGeometry(planeWidth, planeHeight);
    const isTransparent = layer.opacity < 1 || layer.kind !== "background";
    const material = new THREE.MeshBasicMaterial({
      map: texResult.texture,
      transparent: isTransparent,
      opacity: clamp(layer.opacity, 0, 1),
      depthTest: true,
      depthWrite: !isTransparent,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `mesh:${layer.id}`;
    const anchorOffset = computeAnchorLocalOffset(layer.anchor, planeWidth, planeHeight);
    mesh.position.set(anchorOffset.x, anchorOffset.y, 0);

    const rank = depthRankById.get(layer.id) ?? 0;
    mesh.renderOrder = 100 + rank;

    const pivotGroup = new THREE.Group();
    pivotGroup.name = `pivot:${layer.id}`;
    pivotGroup.add(mesh);

    const baseZ = layer.position.z + layer.depth + rank * Z_FIGHTING_EPSILON;
    pivotGroup.position.set(layer.position.x, layer.position.y, baseZ);
    pivotGroup.rotation.set(layer.rotation.x, layer.rotation.y, layer.rotation.z);
    pivotGroup.scale.set(layer.scale.x, layer.scale.y, layer.scale.z);
    pivotGroup.visible = layer.visible ?? true;

    const parentNode = layer.parentId ? nodesById.get(layer.parentId) : undefined;
    if (parentNode) {
      parentNode.pivotGroup.add(pivotGroup);
    } else {
      rootGroup.add(pivotGroup);
    }

    const node: Layer25DNode = {
      spec: layer,
      pivotGroup,
      mesh,
      planeWidth,
      planeHeight,
      baseZ,
      phaseSeed: phaseSeedForLayer(layer.id),
      isFallback: texResult.isFallback,
    };

    nodesById.set(layer.id, node);
    orderedNodes.push(node);
  }

  return {
    rootGroup,
    nodesById,
    orderedNodes,

    update(timeSec: number, sceneDurationSec: number): void {
      for (const node of orderedNodes) {
        const { spec, pivotGroup, mesh, baseZ, phaseSeed } = node;
        const delta = evaluateAnimations(spec.animations, timeSec, sceneDurationSec, phaseSeed);

        pivotGroup.position.set(
          spec.position.x + delta.positionOffset.x,
          spec.position.y + delta.positionOffset.y,
          baseZ + delta.positionOffset.z,
        );
        pivotGroup.rotation.set(
          spec.rotation.x + delta.rotationOffset.x,
          spec.rotation.y + delta.rotationOffset.y,
          spec.rotation.z + delta.rotationOffset.z,
        );
        pivotGroup.scale.set(
          spec.scale.x * delta.scaleMultiplier.x,
          spec.scale.y * delta.scaleMultiplier.y,
          spec.scale.z * delta.scaleMultiplier.z,
        );

        const finalOpacity = clamp(spec.opacity * delta.opacityMultiplier, 0, 1);
        mesh.material.opacity = finalOpacity;
        pivotGroup.visible = (spec.visible ?? true) && finalOpacity > 0.001;
      }

      rootGroup.updateMatrixWorld(true);
    },

    dispose(): void {
      for (const node of orderedNodes) {
        node.mesh.geometry.dispose();
        node.mesh.material.map?.dispose();
        node.mesh.material.dispose();
      }
      orderedNodes.length = 0;
      nodesById.clear();
      rootGroup.clear();
    },
  };
}

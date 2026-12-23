import * as THREE from "three";
import type { EnvironmentAsset } from "../assets/types.js";
import type { GlobalStyleConfig, Object3DSpec, SceneSpec } from "../schema/types.js";
import { evaluateAnimations } from "./animation.js";
import { clamp } from "./easing.js";

export interface Object3DNode {
  readonly spec: Object3DSpec;
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  readonly phaseSeed: number;
}

export interface Environment3DSystem {
  readonly rootGroup: THREE.Group;
  readonly lights: THREE.Light[];
  readonly objectsById: Map<string, Object3DNode>;
  readonly orderedObjects: Object3DNode[];
  update(timeSec: number, sceneDurationSec: number): void;
  dispose(): void;
}

function createPrimitiveGeometry(primitive: Object3DSpec["primitive"]): THREE.BufferGeometry {
  switch (primitive) {
    case "sphere":
      return new THREE.SphereGeometry(0.5, 24, 18);
    case "plane":
      return new THREE.PlaneGeometry(1, 1);
    case "cylinder":
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
    case "cone":
      return new THREE.ConeGeometry(0.5, 1, 24);
    case "box":
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

export function buildEnvironment3DSystem(options: {
  threeScene: THREE.Scene;
  sceneSpec: SceneSpec;
  style: GlobalStyleConfig;
  environment?: EnvironmentAsset;
  phaseSeedForObject: (objectId: string) => number;
}): Environment3DSystem {
  const { threeScene, sceneSpec, style, environment, phaseSeedForObject } = options;

  const rootGroup = new THREE.Group();
  rootGroup.name = `env3d:${sceneSpec.id}`;

  const lights: THREE.Light[] = [];
  const objectsById = new Map<string, Object3DNode>();
  const orderedObjects: Object3DNode[] = [];

  // Configure scene background & atmospheric fog from EnvironmentAsset / GlobalStyle
  threeScene.background = new THREE.Color(style.palette.background);

  const fogColor = environment?.atmosphere?.fogColor ?? style.fogColor;
  const fogDensity = environment?.atmosphere?.fogDensity ?? style.fogDensity ?? 0;
  if (fogColor && fogDensity > 0) {
    threeScene.fog = new THREE.FogExp2(fogColor, fogDensity);
  }

  // Lighting rig for 3D and Hybrid modes
  if (sceneSpec.compositionMode === "3d" || sceneSpec.compositionMode === "hybrid") {
    const ambientColor = environment?.lighting.ambientColor ?? "#3a4566";
    const ambientIntensity = environment?.lighting.ambientIntensity ?? 0.65;
    const keyColor = environment?.lighting.keyLightColor ?? "#ffbe76";
    const keyIntensity = environment?.lighting.keyLightIntensity ?? 1.25;

    const ambient = new THREE.AmbientLight(ambientColor, ambientIntensity);
    const hemi = new THREE.HemisphereLight(keyColor, ambientColor, 0.45);

    const keyLight = new THREE.DirectionalLight(keyColor, keyIntensity);
    keyLight.position.set(4.5, 7.5, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 30;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    keyLight.shadow.bias = -0.0005;

    const rimLight = new THREE.DirectionalLight(style.palette.primary, 0.6);
    rimLight.position.set(-4.0, 3.0, -5.0);

    lights.push(ambient, hemi, keyLight, rimLight);
    for (const light of lights) {
      rootGroup.add(light);
    }
  }

  // Build 3D objects from specification
  for (const objSpec of sceneSpec.objects3d ?? []) {
    const geometry = createPrimitiveGeometry(objSpec.primitive);
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(objSpec.color ?? style.palette.primary),
      roughness: 0.55,
      metalness: 0.15,
      transparent: false,
      opacity: 1,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `obj3d:${objSpec.id}`;
    mesh.position.set(objSpec.position.x, objSpec.position.y, objSpec.position.z);
    mesh.rotation.set(objSpec.rotation.x, objSpec.rotation.y, objSpec.rotation.z);
    mesh.scale.set(objSpec.scale.x, objSpec.scale.y, objSpec.scale.z);
    mesh.castShadow = objSpec.castShadow ?? false;
    mesh.receiveShadow = objSpec.receiveShadow ?? false;

    rootGroup.add(mesh);

    const node: Object3DNode = {
      spec: objSpec,
      mesh,
      phaseSeed: phaseSeedForObject(objSpec.id),
    };
    objectsById.set(objSpec.id, node);
    orderedObjects.push(node);
  }

  return {
    rootGroup,
    lights,
    objectsById,
    orderedObjects,

    update(timeSec: number, sceneDurationSec: number): void {
      for (const node of orderedObjects) {
        const { spec, mesh, phaseSeed } = node;
        const delta = evaluateAnimations(spec.animations, timeSec, sceneDurationSec, phaseSeed);

        mesh.position.set(
          spec.position.x + delta.positionOffset.x,
          spec.position.y + delta.positionOffset.y,
          spec.position.z + delta.positionOffset.z,
        );
        mesh.rotation.set(
          spec.rotation.x + delta.rotationOffset.x,
          spec.rotation.y + delta.rotationOffset.y,
          spec.rotation.z + delta.rotationOffset.z,
        );
        mesh.scale.set(
          spec.scale.x * delta.scaleMultiplier.x,
          spec.scale.y * delta.scaleMultiplier.y,
          spec.scale.z * delta.scaleMultiplier.z,
        );
        const opacity = clamp(delta.opacityMultiplier, 0, 1);
        mesh.material.transparent = opacity < 1;
        mesh.material.opacity = opacity;
      }

      rootGroup.updateMatrixWorld(true);
    },

    dispose(): void {
      for (const node of orderedObjects) {
        node.mesh.geometry.dispose();
        node.mesh.material.dispose();
      }
      for (const light of lights) {
        if ("shadow" in light) {
          const shadowLight = light as THREE.DirectionalLight;
          shadowLight.shadow?.map?.dispose();
          shadowLight.shadow?.mapPass?.dispose();
        }
        light.dispose();
      }
      orderedObjects.length = 0;
      objectsById.clear();
      lights.length = 0;
      rootGroup.clear();
    },
  };
}

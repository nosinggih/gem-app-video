import type { GlobalStyleConfig } from "../schema/types.js";

export interface StylePackDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly style: GlobalStyleConfig;
  readonly subtitlePreset: string;
  readonly recommendedVfxAccent: string;
}

export const STYLE_PACKS: readonly StylePackDefinition[] = [
  {
    id: "style_comic_edutainment_v1",
    name: "Comic Edutainment Dusk",
    description: "Palet senja hangat dengan kontras teal & oranye, cocok untuk sains populer Indonesia.",
    style: {
      stylePackId: "style_comic_edutainment_v1",
      palette: {
        background: "#141b2d",
        primary: "#2a9d8f",
        accent: "#f4a261",
        text: "#f8f9fa",
      },
      lightingPreset: "warm_dusk_rim",
      fogColor: "#1d2438",
      fogDensity: 0.025,
    },
    subtitlePreset: "shorts_bold_center",
    recommendedVfxAccent: "#ffbe76",
  },
  {
    id: "style_cyber_explainer_v1",
    name: "Cyber Tech Explainer",
    description: "Nuansa gelap futuristik dengan aksen cyan neon untuk topik AI, energi, dan teknologi.",
    style: {
      stylePackId: "style_cyber_explainer_v1",
      palette: {
        background: "#070b1a",
        primary: "#00f5d4",
        accent: "#f72585",
        text: "#f1f5f9",
      },
      lightingPreset: "neon_cyan_key",
      fogColor: "#0c1430",
      fogDensity: 0.032,
    },
    subtitlePreset: "shorts_bold_center",
    recommendedVfxAccent: "#00f5d4",
  },
  {
    id: "style_warm_history_v1",
    name: "Warm Documentary & History",
    description: "Palet hangat dokumenter untuk kisah sejarah, budaya, dan biografi.",
    style: {
      stylePackId: "style_warm_history_v1",
      palette: {
        background: "#231917",
        primary: "#d97706",
        accent: "#ef4444",
        text: "#fef3c7",
      },
      lightingPreset: "golden_hour_key",
      fogColor: "#2d1f1b",
      fogDensity: 0.022,
    },
    subtitlePreset: "shorts_bold_center",
    recommendedVfxAccent: "#fbbf24",
  },
  {
    id: "style_minimal_data_v1",
    name: "Minimal Data & Finance",
    description: "Tampilan bersih modern untuk perbandingan data, ekonomi, dan infografis 3D.",
    style: {
      stylePackId: "style_minimal_data_v1",
      palette: {
        background: "#111827",
        primary: "#10b981",
        accent: "#f59e0b",
        text: "#f9fafb",
      },
      lightingPreset: "clean_studio_soft",
      fogColor: "#182130",
      fogDensity: 0.018,
    },
    subtitlePreset: "shorts_bold_center",
    recommendedVfxAccent: "#34d399",
  },
] as const;

const STYLE_PACK_MAP = new Map(STYLE_PACKS.map((p) => [p.id, p]));

export function listStylePacks(): readonly StylePackDefinition[] {
  return STYLE_PACKS;
}

export function getStylePack(id: string): StylePackDefinition {
  const found = STYLE_PACK_MAP.get(id);
  if (!found) {
    throw new Error(`Unknown stylePackId "${id}". Available: ${STYLE_PACKS.map((p) => p.id).join(", ")}`);
  }
  return found;
}

export interface DeltaHAudit {
  generated_at: string;
  artifacts_current: boolean;
  scope: { mesh_m: number; sim_hours: number; q_m3s: number; rain_mm: number; tide_m: number };
  zones: {
    id: string;
    mean_m: { median: number; min: number; max: number };
    spatial_p95_m: { median: number; min: number; max: number };
    mean_direction: "positive_in_tested_cases" | "negative_in_tested_cases" | "changes_sign" | "unresolved";
    case_count: number;
  }[];
  production_engine_diagnostic?: {
    status: string;
    zones?: Record<string, {
      fast_lgbm: { mean_m: number; spatial_p95_m: number };
      lsg_hybrid: { mean_m: number; spatial_p95_m: number };
      mean_absolute_delta_disagreement_m: number;
    }>;
  };
}

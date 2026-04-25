"use client";

import { Card, CardContent } from "@/components/ui/card";
import { DamageTypeBadge, SeverityBadge } from "./badges";

interface FrameCardProps {
  frameIdx: number;
  timestamp: number;
  detections: Array<{
    type: string;
    severity: string;
    confidence: number;
    affected_area_pct: number;
    description: string;
    /** @deprecated Legacy Spanish field */
    tipo?: string;
    /** @deprecated Legacy Spanish field */
    severidad?: string;
    /** @deprecated Legacy Spanish field */
    confianza?: number;
    /** @deprecated Legacy Spanish field */
    area_afectada_pct?: number;
    /** @deprecated Legacy Spanish field */
    descripcion?: string;
  }>;
  conditionGeneral: string;
  thumbnailB64?: string | null;
  error?: boolean;
  requiresImmediateAttention?: boolean;
}

const CONDITION_LABELS: Record<string, string> = {
  GOOD: "Good",
  FAIR: "Fair",
  POOR: "Poor",
  VERY_POOR: "Very Poor",
  UNKNOWN: "Unknown",
  // Legacy Spanish keys
  BUENA: "Good",
  REGULAR: "Fair",
  MALA: "Poor",
  MUY_MALA: "Very Poor",
  DESCONOCIDA: "Unknown",
};

export function FrameCard({
  frameIdx,
  timestamp,
  detections,
  conditionGeneral,
  thumbnailB64,
  error,
  requiresImmediateAttention,
}: FrameCardProps) {
  // Normalize: use English fields, fall back to legacy Spanish fields
  const normalizedDetections = detections.map((d) => ({
    type: d.type || d.tipo || "no_damage",
    severity: d.severity || d.severidad || "MINOR",
  }));

  const hasDamage = normalizedDetections.some((d) => d.type !== "no_damage" && d.type !== "sin_daño" && d.type !== "sin_dano");
  const criticalDamage = normalizedDetections.some(
    (d) => d.severity === "CRITICAL" || d.severity === "CRÍTICO" || d.severity === "CRITICO"
  );

  return (
    <Card
      className={`overflow-hidden transition-all hover:shadow-md ${
        criticalDamage
          ? "border-red-400 ring-1 ring-red-200"
          : hasDamage
          ? "border-amber-300"
          : "border-emerald-200"
      }`}
    >
      <div className="relative">
        {thumbnailB64 ? (
          <img
            src={`data:image/jpeg;base64,${thumbnailB64}`}
            alt={`Frame ${frameIdx}`}
            className="w-full h-28 object-cover"
          />
        ) : (
          <div className="w-full h-28 bg-muted flex items-center justify-center text-muted-foreground text-xs">
            Frame {frameIdx}
          </div>
        )}
        <div className="absolute top-1 left-1 bg-black/70 text-white text-[10px] px-1.5 py-0.5 rounded">
          {timestamp.toFixed(1)}s
        </div>
        {requiresImmediateAttention && (
          <div className="absolute top-1 right-1 bg-red-600 text-white text-[10px] px-1.5 py-0.5 rounded font-bold animate-pulse">
            URGENT
          </div>
        )}
      </div>
      <CardContent className="p-2.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-medium text-foreground">
            Frame #{frameIdx}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {CONDITION_LABELS[conditionGeneral] || conditionGeneral}
          </span>
        </div>
        {error ? (
          <p className="text-xs text-red-500">Analysis error</p>
        ) : detections.length === 0 ? (
          <p className="text-xs text-emerald-600">No damage detected</p>
        ) : (
          <div className="flex flex-wrap gap-1">
            {normalizedDetections.slice(0, 3).map((d, i) => (
              <div key={i} className="flex items-center gap-0.5">
                <DamageTypeBadge type={d.type} />
                <SeverityBadge severity={d.severity} />
              </div>
            ))}
            {normalizedDetections.length > 3 && (
              <span className="text-[10px] text-muted-foreground">
                +{normalizedDetections.length - 3} more
              </span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

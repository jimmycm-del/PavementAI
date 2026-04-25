"use client";

import { Card, CardContent } from "@/components/ui/card";
import { DamageTypeBadge, SeverityBadge } from "./badges";

interface FrameCardProps {
  frameIdx: number;
  timestamp: number;
  detections: Array<{
    tipo: string;
    severidad: string;
    confianza: number;
    area_afectada_pct: number;
    descripcion: string;
  }>;
  conditionGeneral: string;
  thumbnailB64?: string | null;
  error?: boolean;
  requiresImmediateAttention?: boolean;
}

const CONDITION_LABELS: Record<string, string> = {
  BUENA: "Good",
  REGULAR: "Fair",
  MALA: "Poor",
  MUY_MALA: "Very Poor",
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
  const hasDamage = detections.some((d) => d.tipo !== "sin_daño");
  const criticalDamage = detections.some((d) => d.severidad === "CRÍTICO");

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
            {detections.slice(0, 3).map((d, i) => (
              <div key={i} className="flex items-center gap-0.5">
                <DamageTypeBadge tipo={d.tipo} />
                <SeverityBadge severity={d.severidad} />
              </div>
            ))}
            {detections.length > 3 && (
              <span className="text-[10px] text-muted-foreground">
                +{detections.length - 3} more
              </span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

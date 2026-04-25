"use client";

import { Badge } from "@/components/ui/badge";

const SEVERITY_STYLES: Record<string, string> = {
  LEVE: "bg-emerald-100 text-emerald-800 border-emerald-300",
  MODERADO: "bg-amber-100 text-amber-800 border-amber-300",
  SEVERO: "bg-orange-100 text-orange-800 border-orange-300",
  "CRÍTICO": "bg-red-100 text-red-800 border-red-300",
};

const SEVERITY_DOT: Record<string, string> = {
  LEVE: "bg-emerald-500",
  MODERADO: "bg-amber-500",
  SEVERO: "bg-orange-500",
  "CRÍTICO": "bg-red-500",
};

const SEVERITY_LABELS: Record<string, string> = {
  LEVE: "Minor",
  MODERADO: "Moderate",
  SEVERO: "Severe",
  "CRÍTICO": "Critical",
};

interface SeverityBadgeProps {
  severity: string;
  className?: string;
}

export function SeverityBadge({ severity, className = "" }: SeverityBadgeProps) {
  const style = SEVERITY_STYLES[severity] || "bg-gray-100 text-gray-800 border-gray-300";
  const dot = SEVERITY_DOT[severity] || "bg-gray-500";
  const label = SEVERITY_LABELS[severity] || severity;

  return (
    <Badge variant="outline" className={`${style} font-semibold text-xs ${className}`}>
      <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${dot}`} />
      {label}
    </Badge>
  );
}

const DAMAGE_TYPE_LABELS: Record<string, string> = {
  grieta_lineal: "Linear Crack",
  grieta_cocodrilo: "Alligator Crack",
  bache: "Pothole",
  desgaste: "Wear",
  hundimiento: "Subsidence",
  sin_daño: "No Damage",
};

const DAMAGE_TYPE_ICONS: Record<string, string> = {
  grieta_lineal: "📏",
  grieta_cocodrilo: "🐊",
  bache: "🕳️",
  desgaste: "🔄",
  hundimiento: "⬇️",
  sin_daño: "✅",
};

interface DamageTypeBadgeProps {
  tipo: string;
  className?: string;
}

export function DamageTypeBadge({ tipo, className = "" }: DamageTypeBadgeProps) {
  const label = DAMAGE_TYPE_LABELS[tipo] || tipo;
  const icon = DAMAGE_TYPE_ICONS[tipo] || "⚠️";

  return (
    <Badge variant="secondary" className={`text-xs ${className}`}>
      {icon} {label}
    </Badge>
  );
}

const STATUS_STYLES: Record<string, string> = {
  PENDING: "bg-gray-100 text-gray-700 border-gray-300",
  PROCESSING: "bg-blue-100 text-blue-700 border-blue-300",
  COMPLETED: "bg-emerald-100 text-emerald-700 border-emerald-300",
  FAILED: "bg-red-100 text-red-700 border-red-300",
};

const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending",
  PROCESSING: "Processing",
  COMPLETED: "Completed",
  FAILED: "Failed",
};

interface StatusBadgeProps {
  status: string;
  className?: string;
}

export function StatusBadge({ status, className = "" }: StatusBadgeProps) {
  const style = STATUS_STYLES[status] || "bg-gray-100 text-gray-700 border-gray-300";
  const label = STATUS_LABELS[status] || status;
  return (
    <Badge variant="outline" className={`${style} font-medium text-xs ${className}`}>
      {label}
    </Badge>
  );
}

const CONDITION_STYLES: Record<string, string> = {
  BUENA: "bg-emerald-100 text-emerald-800",
  REGULAR: "bg-amber-100 text-amber-800",
  MALA: "bg-orange-100 text-orange-800",
  MUY_MALA: "bg-red-100 text-red-800",
};

const CONDITION_LABELS: Record<string, string> = {
  BUENA: "Good",
  REGULAR: "Fair",
  MALA: "Poor",
  MUY_MALA: "Very Poor",
};

interface ConditionBadgeProps {
  condition: string;
  className?: string;
}

export function ConditionBadge({ condition, className = "" }: ConditionBadgeProps) {
  const style = CONDITION_STYLES[condition] || "bg-gray-100 text-gray-800";
  const label = CONDITION_LABELS[condition] || condition;
  return (
    <Badge className={`${style} text-xs font-medium ${className}`}>
      {label}
    </Badge>
  );
}

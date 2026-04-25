"use client";

import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";

const DAMAGE_COLORS: Record<string, string> = {
  linear_crack: "#f59e0b",
  alligator_crack: "#ef4444",
  pothole: "#8b5cf6",
  wear: "#06b6d4",
  subsidence: "#ec4899",
  no_damage: "#10b981",
  // Legacy Spanish keys
  grieta_lineal: "#f59e0b",
  grieta_cocodrilo: "#ef4444",
  bache: "#8b5cf6",
  desgaste: "#06b6d4",
  hundimiento: "#ec4899",
  sin_daño: "#10b981",
  sin_dano: "#10b981",
};

const SEVERITY_COLORS: Record<string, string> = {
  MINOR: "#10b981",
  MODERATE: "#f59e0b",
  SEVERE: "#f97316",
  CRITICAL: "#ef4444",
  // Legacy Spanish keys
  LEVE: "#10b981",
  MODERADO: "#f59e0b",
  SEVERO: "#f97316",
  "CRÍTICO": "#ef4444",
  CRITICO: "#ef4444",
};

const DAMAGE_LABELS: Record<string, string> = {
  linear_crack: "Linear Crack",
  alligator_crack: "Alligator Crack",
  pothole: "Pothole",
  wear: "Wear",
  subsidence: "Subsidence",
  no_damage: "No Damage",
  // Legacy Spanish keys
  grieta_lineal: "Linear Crack",
  grieta_cocodrilo: "Alligator Crack",
  bache: "Pothole",
  desgaste: "Wear",
  hundimiento: "Subsidence",
  sin_daño: "No Damage",
  sin_dano: "No Damage",
};

const SEVERITY_LABELS: Record<string, string> = {
  MINOR: "Minor",
  MODERATE: "Moderate",
  SEVERE: "Severe",
  CRITICAL: "Critical",
  // Legacy Spanish keys
  LEVE: "Minor",
  MODERADO: "Moderate",
  SEVERO: "Severe",
  "CRÍTICO": "Critical",
  CRITICO: "Critical",
};

interface DamageStatsProps {
  damagesByType: Record<string, number>;
  damagesBySeverity: Record<string, number>;
  totalFrames?: number;
  framesWithDamage?: number;
}

export function DamageStatsPie({
  damagesByType,
}: {
  damagesByType: Record<string, number>;
}) {
  const data = Object.entries(damagesByType)
    .filter(([key]) => key !== "no_damage" && key !== "sin_daño" && key !== "sin_dano")
    .map(([key, value]) => ({
      name: DAMAGE_LABELS[key] || key,
      value,
      color: DAMAGE_COLORS[key] || "#6b7280",
    }));

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-muted-foreground text-sm">
        No damage data
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={50}
          outerRadius={80}
          paddingAngle={3}
          dataKey="value"
          nameKey="name"
        >
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} />
          ))}
        </Pie>
        <Tooltip />
        <Legend
          iconType="circle"
          iconSize={8}
          wrapperStyle={{ fontSize: "11px" }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function SeverityBarChart({
  damagesBySeverity,
}: {
  damagesBySeverity: Record<string, number>;
}) {
  const order = ["MINOR", "MODERATE", "SEVERE", "CRITICAL", "LEVE", "MODERADO", "SEVERO", "CRÍTICO", "CRITICO"];
  const seen = new Set<string>();
  const data = order
    .filter((k) => {
      if (damagesBySeverity[k] === undefined) return false;
      const label = SEVERITY_LABELS[k] || k;
      if (seen.has(label)) return false;
      seen.add(label);
      return true;
    })
    .map((key) => ({
      name: SEVERITY_LABELS[key] || key,
      count: damagesBySeverity[key] || 0,
      fill: SEVERITY_COLORS[key] || "#6b7280",
    }));

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
        No severity data
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} layout="vertical">
        <XAxis type="number" hide />
        <YAxis
          dataKey="name"
          type="category"
          width={70}
          tick={{ fontSize: 11 }}
        />
        <Tooltip />
        <Bar dataKey="count" radius={[0, 4, 4, 0]}>
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.fill} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DamageStats({
  damagesByType,
  damagesBySeverity,
  totalFrames,
  framesWithDamage,
}: DamageStatsProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div>
        <h4 className="text-sm font-semibold mb-2 text-foreground">
          Distribution by Type
        </h4>
        <DamageStatsPie damagesByType={damagesByType} />
      </div>
      <div>
        <h4 className="text-sm font-semibold mb-2 text-foreground">
          Distribution by Severity
        </h4>
        <SeverityBarChart damagesBySeverity={damagesBySeverity} />
      </div>
      {(totalFrames !== undefined || framesWithDamage !== undefined) && (
        <div className="col-span-full grid grid-cols-2 gap-3">
          {totalFrames !== undefined && (
            <div className="bg-muted/50 rounded-lg p-3 text-center">
              <p className="text-2xl font-bold text-foreground">{totalFrames}</p>
              <p className="text-xs text-muted-foreground">
                Frames Analyzed
              </p>
            </div>
          )}
          {framesWithDamage !== undefined && (
            <div className="bg-muted/50 rounded-lg p-3 text-center">
              <p className="text-2xl font-bold text-orange-600">
                {framesWithDamage}
              </p>
              <p className="text-xs text-muted-foreground">
                Frames with Damage
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

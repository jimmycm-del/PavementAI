"use client";

import { useState, useMemo } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  calculateAsphaltCost,
  ASPHALT_PRICING_TIERS,
} from "@/lib/pavement-api";
import { DollarSign, Ruler, AlertCircle } from "lucide-react";

export function CostEstimator() {
  const [lengthFt, setLengthFt] = useState<string>("");
  const [widthFt, setWidthFt] = useState<string>("");

  const result = useMemo(() => {
    const l = parseFloat(lengthFt) || 0;
    const w = parseFloat(widthFt) || 0;
    if (l <= 0 || w <= 0) return null;
    return calculateAsphaltCost(l, w);
  }, [lengthFt, widthFt]);

  const currentTier = useMemo(() => {
    if (!result) return null;
    return ASPHALT_PRICING_TIERS.find(
      (t) => result.area >= t.min && result.area <= t.max
    );
  }, [result]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2">
          <DollarSign className="w-4 h-4" />
          Asphalt Paving Cost Estimate
        </CardTitle>
        <CardDescription>
          Estimated cost based on area dimensions
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Inputs */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="length" className="text-xs font-medium">
              Length (ft)
            </Label>
            <div className="relative">
              <Ruler className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input
                id="length"
                type="number"
                min="1"
                placeholder="e.g. 100"
                value={lengthFt}
                onChange={(e) => setLengthFt(e.target.value)}
                className="pl-8 h-9 text-sm"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="width" className="text-xs font-medium">
              Width (ft)
            </Label>
            <div className="relative">
              <Ruler className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input
                id="width"
                type="number"
                min="1"
                placeholder="e.g. 50"
                value={widthFt}
                onChange={(e) => setWidthFt(e.target.value)}
                className="pl-8 h-9 text-sm"
              />
            </div>
          </div>
        </div>

        {/* Results */}
        {result && (
          <div className="space-y-3">
            {/* Area & Cost */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-muted/50 rounded-lg p-3 text-center">
                <p className="text-lg font-bold text-foreground">
                  {result.area.toLocaleString()}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  sq ft area
                  {result.minArea && " (min 100)"}
                  {result.maxArea && " (max 16,000)"}
                </p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-950/30 rounded-lg p-3 text-center border border-emerald-200 dark:border-emerald-800">
                <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">
                  ${result.cost.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  estimated cost
                </p>
              </div>
            </div>

            {/* Rate Info */}
            {currentTier && (
              <div className="bg-muted/30 rounded-lg p-3 space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Pricing Tier Breakdown
                </p>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-muted-foreground">Rate per sq ft:</span>{" "}
                    <span className="font-medium">
                      ${currentTier.ratePerSqFt.toFixed(2)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Tier range:</span>{" "}
                    <span className="font-medium">
                      {currentTier.min.toLocaleString()} - {currentTier.max.toLocaleString()} sq ft
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Disclaimer */}
            <div className="flex items-start gap-2 text-[10px] text-muted-foreground">
              <AlertCircle className="w-3 h-3 flex-shrink-0 mt-0.5" />
              <p>
                This is an approximate estimate based on standard asphalt paving
                rates. Actual costs may vary depending on location, material
                availability, site conditions, and contractor pricing.
              </p>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!result && (
          <div className="flex flex-col items-center justify-center py-6 text-muted-foreground">
            <DollarSign className="w-8 h-8 mb-2 opacity-30" />
            <p className="text-xs">Enter dimensions to estimate cost</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

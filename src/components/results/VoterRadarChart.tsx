// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import {
  Radar,
  RadarChart as RadarChartBase,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import type { StructuredItem } from '../../types/ahp';
import type { ProfileInfo } from '../../hooks/useProfiles';
import { voterLabel } from './voterLabel';

const VOTER_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];

/**
 * Where the axis ends: the largest priority, rounded up to the next 20%, so that five ticks are whole percentages.
 * The 1e-9 keeps a rounding error (0.6000000000000001) from adding another 20%.
 */
function axisEnd(largest: number): number {
  return Math.min(5, Math.max(1, Math.ceil(largest * 5 - 1e-9))) / 5;
}

interface VoterRadarChartProps {
  criteria: StructuredItem[];
  individualPriorities: Record<string, number[]>;
  profileMap: Record<string, ProfileInfo>;
  /** The person viewing the Results tab, whose own entry reads "You" when they have no display name. */
  currentUserId: string;
}

export default function VoterRadarChart({ criteria, individualPriorities, profileMap, currentUserId }: VoterRadarChartProps) {
  if (!criteria || !individualPriorities) return null;

  const voterIds = Object.keys(individualPriorities);
  if (voterIds.length === 0) return null;

  const displayNameFor = (userId: string): string =>
    voterLabel(userId, profileMap[userId]?.displayName, currentUserId);

  const data = criteria.map((crit, i) => {
    const point: Record<string, string | number> = { criterion: crit.label };
    voterIds.forEach((userId) => {
      point[userId] = individualPriorities[userId]?.[i] ?? 0;
    });
    return point;
  });
  const end = axisEnd(Math.max(...criteria.flatMap((_, i) => voterIds.map((userId) => individualPriorities[userId]?.[i] ?? 0))));

  return (
    <div>
      <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Voter Priority Comparison</h3>
      <ResponsiveContainer width="100%" height={350}>
        <RadarChartBase data={data}>
          <PolarGrid />
          <PolarAngleAxis dataKey="criterion" tick={{ fontSize: 11 }} />
          <PolarRadiusAxis
            domain={[0, end]}
            ticks={[0, 1, 2, 3, 4].map((n) => (n * end) / 4)}
            // Without it recharts rounds the axis's end up to 1, and the outer part of the chart stays empty.
            allowDecimals
            tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`}
            tick={{ fontSize: 10 }}
          />
          {voterIds.map((userId, i) => (
            <Radar
              key={userId}
              name={displayNameFor(userId)}
              dataKey={userId}
              stroke={VOTER_COLORS[i % VOTER_COLORS.length]}
              fill={VOTER_COLORS[i % VOTER_COLORS.length]}
              fillOpacity={0.1}
            />
          ))}
          <Legend />
        </RadarChartBase>
      </ResponsiveContainer>
    </div>
  );
}

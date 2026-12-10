import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  type BarRectangleItem,
} from 'recharts';
import { Focus, Aperture } from 'lucide-react';
import { ChartTooltipProps, GearStatItem } from '../../types/analytics';
import type { SearchFilters } from '../../types/photo';
import {
  buildApertureDrilldownFilter,
  buildFocalLengthDrilldownFilter,
  extractChartEntryName,
  resolveFocalLengthChartState,
} from '../../utils/analyticsDrilldown';

interface ExifToggleButtonProps {
  isActive: boolean;
  label: string;
  onClick: () => void;
}

const ExifToggleButton: React.FC<ExifToggleButtonProps> = ({ isActive, label, onClick }) => (
  <button
    onClick={onClick}
    style={{
      backgroundColor: isActive ? 'var(--bg-elevated)' : 'transparent',
      color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
      border: 'none',
      padding: '4px 8px',
      borderRadius: '4px',
      fontSize: '11px',
      fontWeight: 600,
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    }}
  >
    {label}
  </button>
);

interface ExifBarCardProps {
  title: string;
  icon: React.ReactNode;
  headerControls?: React.ReactNode;
  items: GearStatItem[];
  barColor: string;
  emptyMessage: string;
  customTooltip: React.ComponentType<ChartTooltipProps>;
  onBarClick: (entry: BarRectangleItem, index: number) => void;
}

const ExifBarCard: React.FC<ExifBarCardProps> = ({
  title,
  icon,
  headerControls,
  items,
  barColor,
  emptyMessage,
  customTooltip: CustomTooltip,
  onBarClick,
}) => (
  <div
    style={{
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-subtle)',
      borderRadius: '8px',
      padding: '20px',
      display: 'flex',
      flexDirection: 'column',
    }}
  >
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '18px',
        gap: '8px',
      }}
    >
      <h3
        style={{
          margin: 0,
          fontSize: '14px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          color: 'var(--text-primary)',
          whiteSpace: 'nowrap',
        }}
      >
        {icon}
        <span style={{ whiteSpace: 'nowrap' }}>{title}</span>
      </h3>
      {headerControls}
    </div>
    <div style={{ width: '100%', height: '300px' }}>
      {items.length > 0 ? (
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={items} margin={{ top: 10, right: 10, bottom: 20, left: -20 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
            <XAxis dataKey="name" stroke="var(--text-muted)" fontSize={11} tickLine={false} />
            <YAxis stroke="var(--text-muted)" fontSize={11} tickLine={false} />
            <Tooltip content={<CustomTooltip />} />
            <Bar
              dataKey="count"
              fill={barColor}
              radius={[4, 4, 0, 0]}
              cursor="pointer"
              onClick={onBarClick}
            />
          </BarChart>
        </ResponsiveContainer>
      ) : (
        <div
          style={{
            height: '100%',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            color: 'var(--text-muted)',
            fontSize: '13px',
          }}
        >
          {emptyMessage}
        </div>
      )}
    </div>
  </div>
);

interface ExifBarChartsProps {
  focal_lengths: GearStatItem[];
  focal_lengths_35mm: GearStatItem[];
  apertures: GearStatItem[];
  customTooltip: React.ComponentType<ChartTooltipProps>;
  onDrilldown: (filterPatch: Partial<SearchFilters>) => void;
}

export const ExifBarCharts: React.FC<ExifBarChartsProps> = ({
  focal_lengths,
  focal_lengths_35mm,
  apertures,
  customTooltip,
  onDrilldown,
}) => {
  const [use35mmMode, setUse35mmMode] = useState(true);
  const { isEffective35mmMode, activeFocalLengths } = resolveFocalLengthChartState(
    use35mmMode,
    focal_lengths,
    focal_lengths_35mm,
  );

  const triggerBarDrilldown = (
    entry: BarRectangleItem,
    items: readonly GearStatItem[],
    index: number,
    buildFilter: (label: string) => Partial<SearchFilters> | null,
  ) => {
    const label = extractChartEntryName(entry, items, index);
    if (!label) {
      return;
    }
    const filterPatch = buildFilter(label);
    if (filterPatch) {
      onDrilldown(filterPatch);
    }
  };

  const handleFocalLengthClick = (entry: BarRectangleItem, index: number) => {
    triggerBarDrilldown(entry, activeFocalLengths, index, (label) =>
      buildFocalLengthDrilldownFilter(label, isEffective35mmMode),
    );
  };

  const handleApertureClick = (entry: BarRectangleItem, index: number) => {
    triggerBarDrilldown(entry, apertures, index, buildApertureDrilldownFilter);
  };

  const focalToggleControls = (
    <div
      style={{
        display: 'flex',
        gap: '2px',
        backgroundColor: 'var(--bg-canvas)',
        padding: '2px',
        borderRadius: '6px',
        border: '1px solid var(--border-subtle)',
        flexShrink: 0,
      }}
    >
      <ExifToggleButton
        isActive={use35mmMode}
        label="35mm 환산"
        onClick={() => setUse35mmMode(true)}
      />
      <ExifToggleButton
        isActive={!use35mmMode}
        label="실제 화각"
        onClick={() => setUse35mmMode(false)}
      />
    </div>
  );

  return (
    <>
      <ExifBarCard
        title="화각 선호도"
        icon={<Focus size={16} color="var(--accent-focal)" style={{ flexShrink: 0 }} />}
        headerControls={focalToggleControls}
        items={activeFocalLengths}
        barColor="var(--accent-focal)"
        emptyMessage="화각 메타데이터가 존재하지 않습니다."
        customTooltip={customTooltip}
        onBarClick={handleFocalLengthClick}
      />
      <ExifBarCard
        title="조리개 사용 분포"
        icon={<Aperture size={16} color="var(--accent-focal)" style={{ flexShrink: 0 }} />}
        items={apertures}
        barColor="var(--text-secondary)"
        emptyMessage="조리개 메타데이터가 존재하지 않습니다."
        customTooltip={customTooltip}
        onBarClick={handleApertureClick}
      />
    </>
  );
};

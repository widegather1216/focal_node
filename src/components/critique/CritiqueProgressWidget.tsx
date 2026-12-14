import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Circle, Loader2, Minus, Square } from 'lucide-react';
import { CritiqueStatus } from '../../types/critique';
import {
  CritiqueLiveScoreChip,
  CritiqueSectionChecklistItem,
  CritiqueSectionItemState,
  CritiqueStep3DetailViewModel,
  CritiqueTimelineStepState,
  CritiqueTimelineStepViewModel,
  buildCritiqueTimelineViewModel,
} from '../../utils/critiqueStatusHelpers';

interface CritiqueProgressWidgetProps {
  status: CritiqueStatus | null;
  onCancel?: () => void;
}

const LiveScoreChipsRow: React.FC<{
  chips: CritiqueLiveScoreChip[];
  inline?: boolean;
}> = ({ chips, inline = false }) => (
  <div
    data-testid="critique-live-scores"
    style={inline ? styles.inlineLiveScoresRow : styles.expandedLiveScoresRow}
  >
    {chips.map((chip) => (
      <span key={chip.key} className="font-mono" style={styles.liveScoreChip}>
        <span style={styles.liveScoreLabel}>{chip.label}</span>
        <span style={styles.liveScoreValue}>{chip.formatted}</span>
      </span>
    ))}
  </div>
);

const SummaryHeaderBar: React.FC<{
  progress: number;
  elapsedLabel: string | null;
  onCancel?: () => void;
}> = ({ progress, elapsedLabel, onCancel }) => (
  <div style={styles.summaryHeader}>
    <div style={styles.summaryLeft}>
      <Loader2 size={13} color="var(--accent-focal)" className="spin" style={styles.iconShrink} />
      <span style={styles.summaryTitle}>AI 비평 분석 중</span>
    </div>
    <div style={styles.summaryRight}>
      <span className="font-mono" data-testid="critique-progress-percent" style={styles.progressPercent}>
        {progress}%
      </span>
      {elapsedLabel && (
        <span className="font-mono" data-testid="critique-elapsed-time" style={styles.elapsedText}>
          · {elapsedLabel}
        </span>
      )}
      {onCancel && (
        <button onClick={onCancel} style={styles.cancelButton} title="비평 생성 중단">
          <Square size={9} fill="var(--status-danger)" style={styles.iconShrink} />
          <span>중단</span>
        </button>
      )}
    </div>
  </div>
);

const StepStateIcon: React.FC<{ state: CritiqueTimelineStepState }> = ({ state }) => {
  if (state === 'done') {
    return <Check size={12} color="var(--status-success)" style={styles.iconShrink} />;
  }
  if (state === 'active') {
    return <Loader2 size={12} color="var(--accent-focal)" className="spin" style={styles.iconShrink} />;
  }
  if (state === 'skipped') {
    return <Minus size={12} color="var(--text-muted)" style={styles.iconShrink} />;
  }
  return <Circle size={10} color="var(--text-muted)" style={styles.iconShrink} />;
};

const ChecklistStateIcon: React.FC<{ state: CritiqueSectionItemState }> = ({ state }) => {
  if (state === 'done') {
    return <Check size={11} color="var(--status-success)" style={styles.iconShrink} />;
  }
  if (state === 'active') {
    return <Loader2 size={11} color="var(--accent-focal)" className="spin" style={styles.iconShrink} />;
  }
  return <Circle size={9} color="var(--text-muted)" style={styles.iconShrink} />;
};

const ChecklistItemRow: React.FC<{ item: CritiqueSectionChecklistItem }> = ({ item }) => {
  const labelColor =
    item.state === 'active'
      ? 'var(--text-primary)'
      : item.state === 'done'
      ? 'var(--text-secondary)'
      : 'var(--text-muted)';

  return (
    <div
      data-testid={`critique-section-${item.index}`}
      data-section-state={item.state}
      style={styles.checklistRow}
    >
      <div style={styles.checklistLeft}>
        <ChecklistStateIcon state={item.state} />
        <span style={{ ...styles.checklistLabel, color: labelColor, fontWeight: item.state === 'active' ? 600 : 400 }}>
          {item.label}
        </span>
      </div>
      {item.tokenLabel && (
        <span className="font-mono" style={styles.checklistToken}>
          {item.tokenLabel}
        </span>
      )}
    </div>
  );
};

const Step3ExpandedBody: React.FC<{ detail: CritiqueStep3DetailViewModel }> = ({ detail }) => {
  if (detail.mode === 'preparing') {
    return (
      <div data-testid="critique-step3-preparing" style={styles.detailText}>
        {detail.statusText}
      </div>
    );
  }
  return (
    <div data-testid="critique-step3-checklist" style={styles.checklistContainer}>
      {detail.sections.map((section) => (
        <ChecklistItemRow key={section.index} item={section} />
      ))}
      {detail.mode === 'saving' && (
        <div data-testid="critique-step3-saving" style={styles.savingText}>
          {detail.statusText}
        </div>
      )}
    </div>
  );
};

const StepHeaderRight: React.FC<{
  stepView: CritiqueTimelineStepViewModel;
  liveScoreChips: CritiqueLiveScoreChip[];
}> = ({ stepView, liveScoreChips }) => {
  if (stepView.state === 'active' && stepView.headerMeta) {
    return (
      <span className="font-mono" data-testid={`critique-step-${stepView.step}-meta`} style={styles.headerMeta}>
        {stepView.headerMeta}
      </span>
    );
  }
  if (stepView.state === 'done' && stepView.showLiveScores) {
    return <LiveScoreChipsRow chips={liveScoreChips} inline />;
  }
  if (stepView.collapsedBadge) {
    return (
      <span
        data-testid={`critique-step-${stepView.step}-badge`}
        style={stepView.state === 'skipped' ? styles.skippedBadge : styles.doneBadge}
      >
        {stepView.collapsedBadge}
      </span>
    );
  }
  return null;
};

const TimelineStepExpanded: React.FC<{
  stepView: CritiqueTimelineStepViewModel;
  liveScoreChips: CritiqueLiveScoreChip[];
}> = ({ stepView, liveScoreChips }) => (
  <motion.div
    key={`step-${stepView.step}-expanded`}
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    exit={{ opacity: 0, height: 0 }}
    transition={{ duration: 0.2, ease: 'easeOut' }}
    style={styles.expandedArea}
  >
    {stepView.detailText && (
      <div data-testid={`critique-step-${stepView.step}-detail`} style={styles.detailText}>
        {stepView.detailText}
      </div>
    )}
    {stepView.showLiveScores && <LiveScoreChipsRow chips={liveScoreChips} />}
    {stepView.step3Detail && <Step3ExpandedBody detail={stepView.step3Detail} />}
  </motion.div>
);

const TimelineStepItem: React.FC<{
  stepView: CritiqueTimelineStepViewModel;
  liveScoreChips: CritiqueLiveScoreChip[];
}> = ({ stepView, liveScoreChips }) => {
  const isActive = stepView.state === 'active';
  const labelStyle = isActive
    ? styles.stepLabelActive
    : stepView.state === 'done'
    ? styles.stepLabelDone
    : styles.stepLabelMuted;

  return (
    <div
      data-testid={`critique-step-${stepView.step}`}
      data-step-state={stepView.state}
      style={isActive ? styles.activeStepBox : styles.collapsedStepRow}
    >
      <div style={styles.stepHeaderRow}>
        <div style={styles.stepHeaderLeft}>
          <StepStateIcon state={stepView.state} />
          <span style={labelStyle}>
            {stepView.step}. {stepView.label}
          </span>
        </div>
        <StepHeaderRight stepView={stepView} liveScoreChips={liveScoreChips} />
      </div>
      <AnimatePresence initial={false}>
        {isActive && <TimelineStepExpanded stepView={stepView} liveScoreChips={liveScoreChips} />}
      </AnimatePresence>
    </div>
  );
};

export const CritiqueProgressWidget: React.FC<CritiqueProgressWidgetProps> = ({ status, onCancel }) => {
  const timeline = buildCritiqueTimelineViewModel(status);

  return (
    <div data-testid="critique-progress-widget" style={styles.widgetCard}>
      <SummaryHeaderBar progress={timeline.progress} elapsedLabel={timeline.elapsedLabel} onCancel={onCancel} />
      <div style={styles.progressTrack}>
        <motion.div
          initial={{ width: '0%' }}
          animate={{ width: `${timeline.progress}%` }}
          transition={{ duration: 0.4, ease: 'easeOut' }}
          style={styles.progressFill}
        />
      </div>
      <div data-testid="critique-timeline" style={styles.timelineList}>
        {timeline.steps.map((stepView) => (
          <TimelineStepItem key={stepView.step} stepView={stepView} liveScoreChips={timeline.liveScoreChips} />
        ))}
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  widgetCard: { backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '12px 14px', boxShadow: 'var(--shadow-nav)', color: 'var(--text-primary)', marginBottom: '14px', userSelect: 'none' },
  iconShrink: { flexShrink: 0 },
  summaryHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' },
  summaryLeft: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
  summaryTitle: { fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' },
  summaryRight: { display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 },
  progressPercent: { fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap' },
  elapsedText: { fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap' },
  cancelButton: { background: 'var(--status-danger-subtle)', border: '1px solid var(--status-danger-border)', color: 'var(--status-danger)', borderRadius: '4px', padding: '2px 7px', fontSize: '11px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' },
  progressTrack: { height: '4px', backgroundColor: 'var(--bg-track)', borderRadius: '2px', overflow: 'hidden', marginBottom: '10px' },
  progressFill: { height: '100%', backgroundColor: 'var(--accent-focal)', borderRadius: '2px' },
  timelineList: { display: 'flex', flexDirection: 'column', gap: '6px' },
  collapsedStepRow: { padding: '3px 6px' },
  activeStepBox: { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '8px 10px' },
  stepHeaderRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', minWidth: 0 },
  stepHeaderLeft: { display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 },
  stepLabelActive: { fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' },
  stepLabelDone: { fontSize: '11.5px', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap' },
  stepLabelMuted: { fontSize: '11.5px', fontWeight: 400, color: 'var(--text-muted)', whiteSpace: 'nowrap' },
  headerMeta: { fontSize: '10.5px', color: 'var(--text-muted)', textAlign: 'right', whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere', minWidth: 0 },
  doneBadge: { fontSize: '10.5px', fontWeight: 500, color: 'var(--status-success)', whiteSpace: 'nowrap', flexShrink: 0 },
  skippedBadge: { fontSize: '10.5px', fontWeight: 500, color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 },
  expandedArea: { overflow: 'hidden', paddingLeft: '18px', marginTop: '6px' },
  detailText: { fontSize: '11.5px', lineHeight: 1.45, color: 'var(--text-secondary)', whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' },
  inlineLiveScoresRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' },
  expandedLiveScoresRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', marginTop: '6px' },
  liveScoreChip: { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', padding: '1px 5px', borderRadius: '4px', backgroundColor: 'var(--accent-focal-subtle)', border: '1px solid var(--accent-focal-glow)' },
  liveScoreLabel: { color: 'var(--accent-focal)', fontWeight: 600 },
  liveScoreValue: { color: 'var(--text-primary)', fontWeight: 600 },
  checklistContainer: { display: 'flex', flexDirection: 'column', gap: '4px' },
  checklistRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px', minWidth: 0 },
  checklistLeft: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 },
  checklistLabel: { fontSize: '11.5px', lineHeight: 1.4, whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' },
  checklistToken: { fontSize: '10.5px', color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 },
  savingText: { marginTop: '4px', fontSize: '11px', fontWeight: 600, color: 'var(--accent-focal)' },
};

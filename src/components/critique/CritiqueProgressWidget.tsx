import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Circle, Loader2, Minus, Square } from 'lucide-react';
import { CritiqueStatus } from '../../types/critique';
import {
  CritiqueLiveScoreChip, CritiqueSectionChecklistItem, CritiqueSectionItemState,
  CritiqueStep3DetailViewModel, CritiqueTimelineStepState,
  CritiqueTimelineStepViewModel, buildCritiqueTimelineViewModel,
} from '../../utils/critiqueTimelineHelpers';

interface CritiqueProgressWidgetProps {
  status: CritiqueStatus | null;
  onCancel?: () => void;
}

function renderStatusIcon(state: CritiqueTimelineStepState | CritiqueSectionItemState, iconSize: number, circleSize: number) {
  if (state === 'done') return <Check size={iconSize} color="var(--status-success)" style={styles.iconShrink} />;
  if (state === 'active') return <Loader2 size={iconSize} color="var(--accent-focal)" className="spin" style={styles.iconShrink} />;
  if (state === 'skipped') return <Minus size={iconSize} color="var(--text-muted)" style={styles.iconShrink} />;
  return <Circle size={circleSize} color="var(--text-muted)" style={styles.iconShrink} />;
}

const LiveScoreChipsRow: React.FC<{ chips: CritiqueLiveScoreChip[]; inline?: boolean }> = ({ chips, inline = false }) => (
  <div data-testid="critique-live-scores" style={inline ? styles.inlineLiveScoresRow : styles.expandedLiveScoresRow}>
    {chips.map((chip, index) => {
      const isAccent = chip.variant === 'accent';
      return (
        <motion.span
          key={chip.key}
          data-chip-variant={chip.variant}
          initial={{ opacity: 0, scale: 0.88 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.18, delay: index * 0.04, ease: 'easeOut' }}
          className="font-mono"
          style={isAccent ? styles.liveScoreChipAccent : styles.liveScoreChipNeutral}
        >
          <span style={isAccent ? styles.liveScoreLabelAccent : styles.liveScoreLabelNeutral}>{chip.label}</span>
          <span style={isAccent ? styles.liveScoreValueAccent : styles.liveScoreValueNeutral}>{chip.formatted}</span>
        </motion.span>
      );
    })}
  </div>
);

const SummaryHeaderBar: React.FC<{
  progress: number; elapsedLabel: string | null; etaLabel: string | null; onCancel?: () => void;
}> = ({ progress, elapsedLabel, etaLabel, onCancel }) => (
  <div style={styles.summaryHeader}>
    <div style={styles.summaryLeft}>
      <Loader2 size={13} color="var(--accent-focal)" className="spin" style={styles.iconShrink} />
      <span style={styles.summaryTitle}>AI 비평 분석 중</span>
    </div>
    <div style={styles.summaryRight}>
      <span className="font-mono" data-testid="critique-progress-percent" style={styles.progressPercent}>{progress}%</span>
      {elapsedLabel && <span className="font-mono" data-testid="critique-elapsed-time" style={styles.elapsedText}>· {elapsedLabel}</span>}
      {etaLabel && <span className="font-mono" data-testid="critique-eta-label" style={styles.etaText}>· {etaLabel}</span>}
      {onCancel && (
        <button type="button" onClick={onCancel} style={styles.cancelButton} title="비평 생성 중단">
          <Square size={9} fill="var(--status-danger)" style={styles.iconShrink} />
          <span>중단</span>
        </button>
      )}
    </div>
  </div>
);

const ChecklistItemRow: React.FC<{ item: CritiqueSectionChecklistItem }> = ({ item }) => {
  const labelColor =
    item.state === 'active' ? 'var(--text-primary)' : item.state === 'done' ? 'var(--text-secondary)' : 'var(--text-muted)';
  return (
    <div data-testid={`critique-section-${item.index}`} data-section-state={item.state} style={styles.checklistRow}>
      <div style={styles.checklistLeft}>
        <span style={styles.iconBox16}>{renderStatusIcon(item.state, 11, 9)}</span>
        <span style={{ ...styles.checklistLabel, color: labelColor, fontWeight: item.state === 'active' ? 600 : 400 }}>
          {item.label}
        </span>
      </div>
    </div>
  );
};

const Step3ExpandedBody: React.FC<{ detail: CritiqueStep3DetailViewModel }> = ({ detail }) => {
  if (detail.mode === 'preparing') {
    return (
      <div style={styles.preparingRow}>
        <span data-testid="critique-step3-preparing" style={styles.detailText}>{detail.statusText}</span>
        {detail.cacheHint && <span data-testid="critique-step3-cache-hint" style={styles.cacheHintBadge}>{detail.cacheHint}</span>}
      </div>
    );
  }
  return (
    <div data-testid="critique-step3-checklist" style={styles.checklistContainer}>
      {detail.sections.map((section) => <ChecklistItemRow key={section.index} item={section} />)}
      {detail.mode === 'polishing' && (
        <div data-testid="critique-step3-polishing" style={styles.statusFooterRow}>
          <Loader2 size={10} color="var(--accent-focal)" className="spin" style={styles.iconShrink} />
          <span>{detail.statusText}</span>
        </div>
      )}
      {detail.mode === 'saving' && <div data-testid="critique-step3-saving" style={styles.statusFooterRow}>{detail.statusText}</div>}
    </div>
  );
};

const StepHeaderRight: React.FC<{ stepView: CritiqueTimelineStepViewModel }> = ({ stepView }) => {
  if (stepView.state === 'active' && stepView.headerMeta) {
    return (
      <span className="font-mono" data-testid={`critique-step-${stepView.step}-meta`} style={styles.headerMeta}>
        {stepView.headerMeta}
      </span>
    );
  }
  if (stepView.collapsedBadge) {
    return (
      <span
        className={stepView.durationLabel ? 'font-mono' : undefined}
        data-testid={`critique-step-${stepView.step}-badge`}
        style={stepView.state === 'skipped' ? styles.skippedBadge : styles.doneBadge}
      >
        {stepView.collapsedBadge}
      </span>
    );
  }
  return null;
};

const Step1LoadingMiniBar: React.FC<{ loadingRatio: number }> = ({ loadingRatio }) => (
  <div data-testid="critique-step-1-loading-bar" data-loading-ratio={loadingRatio.toFixed(3)} style={styles.miniProgressTrack}>
    <motion.div
      initial={{ width: '0%' }}
      animate={{ width: `${Math.round(loadingRatio * 100)}%` }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      style={styles.miniProgressFill}
    />
  </div>
);

const TimelineStepExpanded: React.FC<{ stepView: CritiqueTimelineStepViewModel; liveScoreChips: CritiqueLiveScoreChip[] }> = ({
  stepView, liveScoreChips,
}) => (
  <motion.div
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    exit={{ opacity: 0, height: 0 }}
    transition={{ duration: 0.2, ease: 'easeOut' }}
    style={styles.expandedArea}
  >
    <div style={styles.expandedInner}>
      {stepView.expandedSubLabel && (
        <div className="font-mono" data-testid={`critique-step-${stepView.step}-sublabel`} style={styles.expandedSubLabel}>
          {stepView.expandedSubLabel}
        </div>
      )}
      {stepView.detailText && <div data-testid={`critique-step-${stepView.step}-detail`} style={styles.detailText}>{stepView.detailText}</div>}
      {stepView.loadingRatio !== null && <Step1LoadingMiniBar loadingRatio={stepView.loadingRatio} />}
      {stepView.showLiveScores && <LiveScoreChipsRow chips={liveScoreChips} />}
      {stepView.step3Detail && <Step3ExpandedBody detail={stepView.step3Detail} />}
    </div>
  </motion.div>
);

const StepRailColumn: React.FC<{
  step: number; state: CritiqueTimelineStepState; isActive: boolean; isLast: boolean; prevStepDone: boolean;
}> = ({ step, state, isActive, isLast, prevStepDone }) => (
  <div style={styles.railColumn}>
    {step === 1 ? (
      <div style={{ height: isActive ? '9px' : '3px', flexShrink: 0 }} />
    ) : (
      <div style={{ ...styles.railTopConnector, height: isActive ? '7px' : '1px', backgroundColor: prevStepDone ? 'var(--status-success)' : 'var(--border-subtle)' }} />
    )}
    <div data-testid={`critique-step-${step}-icon`} style={styles.iconBox16}>{renderStatusIcon(state, 12, 10)}</div>
    {!isLast && (
      <div
        data-testid={`critique-rail-${step}`}
        data-rail-state={state === 'done' ? 'done' : 'default'}
        style={{ ...styles.railBottomLine, backgroundColor: state === 'done' ? 'var(--status-success)' : 'var(--border-subtle)' }}
      />
    )}
  </div>
);

const TimelineStepItem: React.FC<{
  stepView: CritiqueTimelineStepViewModel; liveScoreChips: CritiqueLiveScoreChip[]; isLast: boolean; prevStepDone: boolean;
}> = ({ stepView, liveScoreChips, isLast, prevStepDone }) => {
  const isActive = stepView.state === 'active';
  const labelStyle = isActive ? styles.stepLabelActive : stepView.state === 'done' ? styles.stepLabelDone : styles.stepLabelMuted;
  const showInlineScores = !isActive && stepView.state === 'done' && stepView.showLiveScores;
  return (
    <div data-testid={`critique-step-${stepView.step}`} data-step-state={stepView.state} style={styles.timelineStepRow}>
      <StepRailColumn step={stepView.step} state={stepView.state} isActive={isActive} isLast={isLast} prevStepDone={prevStepDone} />
      <div style={{ ...styles.stepContentColumn, paddingBottom: isLast ? 0 : '6px' }}>
        <div
          data-testid={isActive ? `critique-step-${stepView.step}-card` : undefined}
          data-waiting={isActive ? (stepView.isWaiting ? 'true' : 'false') : undefined}
          className={isActive && stepView.isWaiting ? 'critique-wait-shimmer' : undefined}
          style={isActive ? styles.activeStepBox : styles.collapsedStepRow}
        >
          <div style={styles.stepHeaderRow}>
            <div style={styles.stepHeaderLeft}><span style={labelStyle}>{stepView.step}. {stepView.label}</span></div>
            <StepHeaderRight stepView={stepView} />
          </div>
          <AnimatePresence mode="wait" initial={false}>
            {isActive ? (
              <TimelineStepExpanded key={`step-${stepView.step}-expanded`} stepView={stepView} liveScoreChips={liveScoreChips} />
            ) : showInlineScores ? (
              <motion.div
                key={`step-${stepView.step}-inline-scores`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
              >
                <LiveScoreChipsRow chips={liveScoreChips} inline />
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

export const CritiqueProgressWidget: React.FC<CritiqueProgressWidgetProps> = ({ status, onCancel }) => {
  const timeline = buildCritiqueTimelineViewModel(status);
  return (
    <div data-testid="critique-progress-widget" style={styles.widgetCard}>
      <SummaryHeaderBar progress={timeline.progress} elapsedLabel={timeline.elapsedLabel} etaLabel={timeline.etaLabel} onCancel={onCancel} />
      <div role="progressbar" aria-label="AI 비평 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={timeline.progress} style={styles.progressTrack}>
        <motion.div initial={{ width: '0%' }} animate={{ width: `${timeline.progress}%` }} transition={{ duration: 0.4, ease: 'easeOut' }} style={styles.progressFill} />
      </div>
      <div data-testid="critique-timeline" style={styles.timelineList}>
        {timeline.steps.map((stepView, index) => (
          <TimelineStepItem
            key={stepView.step}
            stepView={stepView}
            liveScoreChips={timeline.liveScoreChips}
            isLast={index === timeline.steps.length - 1}
            prevStepDone={index > 0 && timeline.steps[index - 1].state === 'done'}
          />
        ))}
      </div>
    </div>
  );
};

const chipBase: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', padding: '1px 5px', borderRadius: '4px' };
const styles: Record<string, React.CSSProperties> = {
  widgetCard: { backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '12px 14px', color: 'var(--text-primary)', userSelect: 'none' },
  iconShrink: { flexShrink: 0 },
  iconBox16: { width: '16px', height: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  summaryHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', rowGap: '4px', marginBottom: '8px' },
  summaryLeft: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
  summaryTitle: { fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' },
  summaryRight: { display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 },
  progressPercent: { fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  elapsedText: { fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  etaText: { fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  cancelButton: { background: 'var(--status-danger-subtle)', border: '1px solid var(--status-danger-border)', color: 'var(--status-danger)', borderRadius: '4px', padding: '2px 7px', fontSize: '11px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' },
  progressTrack: { height: '4px', backgroundColor: 'var(--bg-track)', borderRadius: '2px', overflow: 'hidden', marginBottom: '10px' },
  progressFill: { height: '100%', backgroundColor: 'var(--accent-focal)', borderRadius: '2px' },
  timelineList: { display: 'flex', flexDirection: 'column', gap: 0 },
  timelineStepRow: { display: 'flex', alignItems: 'stretch', gap: '8px' },
  railColumn: { width: '16px', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center' },
  railTopConnector: { width: '1px', marginBottom: '2px', flexShrink: 0 },
  railBottomLine: { width: '1px', flex: 1, minHeight: '6px', marginTop: '2px' },
  stepContentColumn: { flex: 1, minWidth: 0 },
  collapsedStepRow: { padding: '3px 2px' },
  activeStepBox: { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderLeft: '2px solid var(--accent-focal)', borderRadius: '6px', padding: '8px 10px' },
  stepHeaderRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', minWidth: 0 },
  stepHeaderLeft: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
  stepLabelActive: { fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' },
  stepLabelDone: { fontSize: '11.5px', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap' },
  stepLabelMuted: { fontSize: '11.5px', fontWeight: 400, color: 'var(--text-muted)', whiteSpace: 'nowrap' },
  headerMeta: { fontSize: '10.5px', color: 'var(--text-muted)', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', flexShrink: 0 },
  doneBadge: { fontSize: '10.5px', fontWeight: 500, color: 'var(--status-success)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', flexShrink: 0 },
  skippedBadge: { fontSize: '10.5px', fontWeight: 500, color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 },
  expandedArea: { overflow: 'hidden' },
  expandedInner: { paddingTop: '6px' },
  expandedSubLabel: { fontSize: '10.5px', color: 'var(--text-muted)', marginBottom: '4px', fontVariantNumeric: 'tabular-nums' },
  detailText: { fontSize: '11.5px', lineHeight: 1.45, color: 'var(--text-secondary)', whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' },
  miniProgressTrack: { height: '2px', backgroundColor: 'var(--bg-track)', borderRadius: '1px', overflow: 'hidden', marginTop: '6px' },
  miniProgressFill: { height: '100%', backgroundColor: 'var(--accent-focal)', borderRadius: '1px' },
  preparingRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' },
  cacheHintBadge: { fontSize: '10px', fontWeight: 500, color: 'var(--status-success)', backgroundColor: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', borderRadius: '4px', padding: '1px 5px', whiteSpace: 'nowrap' },
  inlineLiveScoresRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-start', gap: '4px', marginTop: '4px' },
  expandedLiveScoresRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', marginTop: '6px' },
  liveScoreChipNeutral: { ...chipBase, backgroundColor: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' },
  liveScoreChipAccent: { ...chipBase, backgroundColor: 'var(--accent-focal-subtle)', border: '1px solid var(--accent-focal-glow)' },
  liveScoreLabelNeutral: { color: 'var(--text-muted)', fontWeight: 500 },
  liveScoreValueNeutral: { color: 'var(--text-primary)', fontWeight: 600 },
  liveScoreLabelAccent: { color: 'var(--accent-focal)', fontWeight: 600 },
  liveScoreValueAccent: { color: 'var(--text-primary)', fontWeight: 700 },
  checklistContainer: { display: 'flex', flexDirection: 'column', gap: '4px' },
  checklistRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px', minWidth: 0 },
  checklistLeft: { display: 'flex', alignItems: 'flex-start', gap: '6px', minWidth: 0, flex: 1 },
  checklistLabel: { fontSize: '11.5px', lineHeight: 1.4, whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' },
  statusFooterRow: { marginTop: '4px', display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', fontWeight: 600, color: 'var(--accent-focal)' },
};

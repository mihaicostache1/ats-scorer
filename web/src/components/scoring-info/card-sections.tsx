import * as React from "react";
import { AlertTriangle, Ban, Check, Eye, FlaskConical, HandHelping, Scale } from "lucide-react";

import { Callout, Panel } from "@/components/fairness/fairness-parts";
import { HELD_EQUAL, TESTED_GROUPS, TESTED_SIGNALS } from "@/components/fairness/fairness-scope";
import { Badge } from "@/components/ui/badge";
import { BAND_STYLE } from "@/components/scoring/bands";
import { cn } from "@/lib/utils";
import {
  formatInterval,
  formatMetricValue,
  formatWeight,
  shortHash,
  sourceLabel,
  type ModelCard,
} from "./model-card";
import type { ScorerModel } from "./activate-model-dialog";

function BulletList({ items, icon: Icon }: { items: string[]; icon: typeof Check }) {
  return (
    <ul className="space-y-2">
      {items.map((text) => (
        <li key={text} className="text-foreground/90 flex gap-2.5 text-[13.5px] leading-relaxed">
          <Icon className="text-muted-foreground mt-[3px] size-3.5 shrink-0" aria-hidden="true" />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

const SUB = "text-foreground text-[13px] font-semibold";

/**
 * Says which model a section describes. The API gives the active model only a version, type and
 * hash, so its own weights, bands and inputs are not available: they come from the evaluated
 * model's card. When the two versions differ the section must not read as the active model's.
 */
function ModelScope({ active, card }: { active: ScorerModel; card: ModelCard }) {
  const evaluated = card.model.model_version;
  if (active.version === evaluated) {
    return (
      <p className="text-muted-foreground mb-4 text-xs">
        Describes <span className="font-mono">{evaluated}</span>, the version in use.
      </p>
    );
  }
  return (
    <p
      data-model-scope="evaluated"
      className="border-warning text-foreground/90 mb-4 border-l-2 pl-3 text-[12.5px] leading-relaxed"
    >
      <span className="font-semibold">Evaluated model, not the one in use.</span> This describes{" "}
      <span className="font-mono text-[12px] break-all">{evaluated}</span>. The version in use,{" "}
      <span className="font-mono text-[12px] break-all">{active.version}</span>, may weigh and band
      scores differently; its own weights and bands are not published here.
    </p>
  );
}

/** What the evaluated model outputs and which embedding model it uses. */
function ModelOutline({ card }: { card: ModelCard }) {
  return (
    <div className="space-y-1.5">
      <p className="text-foreground/90 text-[13.5px] leading-relaxed">{card.model.output}</p>
      <p className="text-muted-foreground text-xs">
        Text similarity uses {card.model.embedding_model.model}, pinned to revision{" "}
        <span className="font-mono">{card.model.embedding_model.revision.slice(0, 8)}</span>.
      </p>
    </div>
  );
}

/** The version in use now, and whether the evaluation below was measured on it. */
export function ActiveModelPanel({
  active,
  card,
}: {
  active: ScorerModel;
  /** Null when the evaluation summary could not be loaded or read. */
  card: ModelCard | null;
}) {
  const evaluated = card?.model.model_version ?? null;
  const sameModel = evaluated === active.version;
  return (
    <Panel
      title="The model in use"
      description="The version that produces every score in your organization right now."
    >
      <div className="space-y-4">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground text-xs">Active version</dt>
            <dd className="text-foreground mt-0.5 font-mono text-[13px] break-all">
              {active.version}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Type</dt>
            <dd className="text-foreground mt-0.5">{active.type}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Configuration</dt>
            <dd className="text-foreground mt-0.5 font-mono text-[13px]">
              {shortHash(active.config_hash)}
            </dd>
          </div>
        </dl>
        {card && sameModel && <ModelOutline card={card} />}
        {card && !sameModel && (
          <Callout tone="info" title="The figures below describe a different version" role="status">
            The weights, bands, inputs and measurements below belong to{" "}
            <span className="font-mono text-[12.5px]">{evaluated}</span>, the version that was
            evaluated, not to the version in use. Check the version history before relying on them
            for the version in use.
          </Callout>
        )}
      </div>
    </Panel>
  );
}

export function FactorsPanel({ card, active }: { card: ModelCard; active: ScorerModel }) {
  return (
    <Panel
      title="What a score is made of"
      description="Each part is scored for one job, then combined with fixed weights into a number from 0 to 100."
    >
      <ModelScope active={active} card={card} />
      {active.version !== card.model.model_version && (
        <div className="mb-5">
          <ModelOutline card={card} />
        </div>
      )}
      <div className="space-y-5">
        <ul className="space-y-3">
          {card.components.items.map((item) => (
            <li key={item.name}>
              <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                <span className="text-foreground font-medium">{item.label}</span>
                <span className="text-foreground font-mono tabular-nums">
                  {formatWeight(item.weight)}
                </span>
              </div>
              <div
                role="meter"
                aria-label={`${item.label} weight`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(item.weight * 100)}
                aria-valuetext={`${formatWeight(item.weight)} of the score`}
                className="bg-secondary mt-1.5 h-1.5 overflow-hidden rounded-full"
              >
                <div
                  className="bg-primary h-full rounded-full"
                  style={{ width: formatWeight(item.weight) }}
                />
              </div>
            </li>
          ))}
        </ul>

        <section aria-label="What the model reads">
          <h3 className={cn(SUB, "mb-2")}>What the model reads</h3>
          <BulletList items={card.inputs.read} icon={Eye} />
        </section>

        <section aria-label="Bands">
          <h3 className={cn(SUB, "mb-2")}>Bands</h3>
          <ul className="flex flex-wrap gap-2">
            {card.bands.items.map((band) => (
              <li
                key={band.band}
                className={cn(
                  "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-medium",
                  BAND_STYLE[band.band]
                )}
              >
                {band.label}
                <span className="font-mono tabular-nums">from {band.from}</span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-2 text-xs">
            A band is a reading aid, not a verdict. The same score can mean different things in
            different jobs.
          </p>
        </section>
      </div>
    </Panel>
  );
}

export function ExcludedPanel({ card, active }: { card: ModelCard; active: ScorerModel }) {
  return (
    <Panel
      title="What is left out"
      description="Removed from the CV text before it is scored or compared. Removal is rule-based and English-first, so some of it can slip through."
    >
      <ModelScope active={active} card={card} />
      <div className="space-y-5">
        <BulletList items={card.inputs.removed_before_scoring} icon={Ban} />
        <section aria-label="Known proxies that are kept">
          <h3 className={cn(SUB, "mb-1")}>Kept on purpose</h3>
          <p className="text-muted-foreground mb-2 text-xs">
            These can correlate with protected traits. They stay because they matter for the work.
            The fairness check varied only the affinity-group line among them; for the rest it says
            nothing about their effect.
          </p>
          <BulletList items={card.inputs.kept_known_proxies} icon={Scale} />
        </section>
      </div>
    </Panel>
  );
}

export function EvaluationPanel({ card, active }: { card: ModelCard; active: ScorerModel }) {
  // Redaction off exists only inside the check, to show what redaction prevents: it is not what
  // production runs, so a failure there is not reported as one.
  const failing = card.fairness.results.filter((r) => r.redaction && !r.passes_four_fifths);
  return (
    <Panel
      title="How well it was tested"
      description={`Evaluation summary, last updated ${card.updated}.`}
    >
      <ModelScope active={active} card={card} />
      <div className="space-y-5">
        <section aria-label="Evaluation data">
          <h3 className={cn(SUB, "mb-2")}>Data used</h3>
          <ul className="space-y-2">
            {card.evaluation_data.map((set) => (
              <li key={set.id} className="flex flex-wrap items-center gap-2 text-[13.5px]">
                {set.synthetic && (
                  <Badge variant="warning">
                    <FlaskConical className="size-3" aria-hidden="true" />
                    Synthetic
                  </Badge>
                )}
                <span className="text-foreground/90">{set.description}</span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-label="Measurements">
          <h3 className={cn(SUB, "mb-2")}>Measurements</h3>
          <dl className="divide-border divide-y">
            {card.metrics.map((metric) => {
              const interval = formatInterval(metric.interval95);
              return (
                <div
                  key={metric.id}
                  className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
                >
                  <dt className="text-foreground/90 text-[13.5px]">{metric.label}</dt>
                  <dd className="shrink-0 text-right">
                    <span className="text-foreground font-mono text-sm font-semibold tabular-nums">
                      {formatMetricValue(metric.value)}
                    </span>
                    {interval && (
                      <span className="text-muted-foreground ml-2 text-xs">95%: {interval}</span>
                    )}
                    <span className="text-muted-foreground block text-[11.5px]">
                      {sourceLabel(card, metric.source)}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>

        <section aria-label="Fairness check">
          <h3 className={cn(SUB, "mb-1")}>Fairness check</h3>
          <p className="text-foreground/90 text-[13.5px] leading-relaxed">
            {card.fairness.description}
          </p>
          <p className="text-muted-foreground mt-1.5 text-xs">
            {failing.length === 0
              ? `With redaction on, as in production, no group in the two groupings checked fell below the four-fifths line (${card.fairness.four_fifths_threshold}) in the top ${card.fairness.top_k}.`
              : `With redaction on, ${failing.length} grouping${failing.length === 1 ? "" : "s"} fell below the four-fifths line (${card.fairness.four_fifths_threshold}) in the top ${card.fairness.top_k}.`}{" "}
            Admins can open the full report on the Fairness page.
          </p>
          <p
            data-fairness-scope=""
            className="text-muted-foreground mt-1.5 text-xs leading-relaxed"
          >
            Limited to what was tested: gender and age band, with {TESTED_GROUPS}, and these signals
            written into synthetic CVs: {TESTED_SIGNALS}. {HELD_EQUAL[0].toUpperCase()}
            {HELD_EQUAL.slice(1)} were held equal, so nothing here speaks to them, to other
            protected traits or to real candidates.
          </p>
        </section>

        <section aria-label="Learned ranker decision">
          <h3 className={cn(SUB, "mb-1")}>Learned ranker</h3>
          <p className="text-foreground/90 text-[13.5px] leading-relaxed">
            {card.learned_ranker.decision}
          </p>
        </section>
      </div>
    </Panel>
  );
}

export function LimitationsPanel({ card }: { card: ModelCard }) {
  return (
    <section
      aria-labelledby="limits-heading"
      className="surface before:bg-warning relative overflow-hidden rounded-xl before:absolute before:inset-y-0 before:left-0 before:w-[3px]"
    >
      <div className="border-border border-b px-4 py-3.5 pl-5 sm:px-5">
        <h2 id="limits-heading" className="text-foreground text-[15px] font-semibold">
          Known limitations
        </h2>
        <p className="text-muted-foreground mt-0.5 text-[12.5px]">
          Read these before relying on a score.
        </p>
      </div>
      <div className="px-4 py-4 pl-5 sm:px-5">
        <BulletList items={card.limits} icon={AlertTriangle} />
        <h3 className={cn(SUB, "mt-5 mb-2")}>Not for</h3>
        <BulletList items={card.out_of_scope_use} icon={Ban} />
      </div>
    </section>
  );
}

const REVIEW_STEPS = [
  "Tell the hiring team you want a person, not the score, to assess your application. Use the contact on the job posting.",
  "A recruiter or admin records a human-only assessment request for your application. In this release that is done through the API; there are no on-screen controls for it yet.",
  "The score is still calculated, but the recruiter must set it aside and read your CV themselves.",
  "Only a person moves an application between stages, and a rejection always needs a reason from a fixed list.",
];

/** Instructions for requesting a human review, then the safeguards the model card lists. */
export function HumanReviewPanel({ card }: { card: ModelCard }) {
  return (
    <Panel
      title="Asking for a human review"
      description="The system ranks and explains. People decide."
    >
      <div className="space-y-5">
        <ol className="space-y-2.5">
          {REVIEW_STEPS.map((step, index) => (
            <li key={step} className="flex gap-3 text-[13.5px] leading-relaxed">
              <span
                aria-hidden="true"
                className="bg-secondary text-secondary-foreground mt-px flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px]"
              >
                {index + 1}
              </span>
              <span className="text-foreground/90">{step}</span>
            </li>
          ))}
        </ol>
        <section aria-label="Safeguards">
          <h3 className={cn(SUB, "mb-2")}>Safeguards built in</h3>
          <ul className="space-y-2">
            {card.human_oversight.map((item) => (
              <li
                key={item.design}
                className="text-foreground/90 flex gap-2.5 text-[13.5px] leading-relaxed"
              >
                <HandHelping
                  className="text-muted-foreground mt-[3px] size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{item.design}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Panel>
  );
}

const STATUS_BADGE = {
  current: "success",
  superseded: "secondary",
  baseline: "outline",
  experiment: "info",
} as const;

export function VersionsPanel({ card }: { card: ModelCard }) {
  return (
    <Panel title="Version history" description="What changed between scorer releases.">
      <ol className="divide-border divide-y">
        {card.versions
          .slice()
          .reverse()
          .map((v) => (
            <li key={v.version} className="space-y-1 py-2.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-foreground font-mono text-[13px]">{v.version}</span>
                <Badge variant={STATUS_BADGE[v.status]}>{v.status}</Badge>
                <span className="text-muted-foreground text-xs">{v.date}</span>
              </div>
              <p className="text-foreground/90 text-[13px] leading-relaxed">{v.change}</p>
            </li>
          ))}
      </ol>
    </Panel>
  );
}

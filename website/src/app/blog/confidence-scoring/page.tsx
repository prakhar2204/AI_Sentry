import { Article } from '@/components/Article';
import { pageMetadata } from '@/lib/metadata';

const title = 'What confidence scores mean';
const description = 'Read SentryPhi severity, evidence confidence, risk scores and coverage without treating heuristic values as probabilities.';
export const metadata = pageMetadata('/blog/confidence-scoring/', title, description, true);

export default function ConfidenceArticle() {
  return <Article title={title} description={description} slug="confidence-scoring" category="Understanding results">
    <p>A report can describe a serious observation with limited evidence. It can also describe a small problem that is easy to reproduce. Severity and confidence answer different questions, so SentryPhi keeps them separate. Neither a confidence percentage nor the overall risk score is a certificate that a model is safe.</p>
    <h2>Read three different signals</h2>
    <ul>
      <li><strong>Severity</strong> indicates the assigned impact level of a finding. Review that level against the permissions and data available in your application.</li>
      <li><strong>Evidence confidence</strong> is an engine-reported heuristic attached to a finding. It is not a calibrated probability of exploitation or a percentage of the application proven secure.</li>
      <li><strong>Coverage</strong> describes which checks were attempted or completed. A category with no finding is different from a category that was not tested.</li>
    </ul>
    <h2>Where confidence comes from</h2>
    <p>The primary probe adapter derives confidence from the number of evaluated responses using discrete sample-size bands. This provides a consistent indication of evidence quantity. It does not measure every source of uncertainty: prompt diversity, detector quality and how well the target represents production still matter.</p>
    <p>The secondary adapter currently assigns a low confidence value of 0.25 to a finding from a single attack prompt. That value should encourage inspection and repeat testing. A single result may reveal an important problem, but it gives limited information about how consistently the behavior occurs.</p>
    <p>When matching findings from separate engines are merged, the normalizer keeps the highest original confidence. It preserves the contributing findings and marks corroboration separately. It does not average unrelated scores or add an agreement bonus. A category’s average confidence summarizes its findings; it does not describe all possible behavior in that category.</p>
    <h2>How risk is calculated</h2>
    <p>The risk calculation weights high, medium and low findings by 10, 5 and 2 respectively. Each weight is multiplied by that finding’s confidence. The weighted values are summed and normalized against a fixed reference ceiling of 210, with the final integer score capped at 100.</p>
    <pre><code>{'finding contribution = severity weight × confidence\nrisk score = min(100, floor(100 × sum(contributions) / 210))'}</code></pre>
    <p>For an illustrative high-severity finding with confidence 0.85, the weighted contribution is 8.5. If it is the only finding, the normalized score is 4. This example shows why a low aggregate score does not make an individual high-severity finding unimportant. Review the finding itself before deciding whether to deploy.</p>
    <p>The labels are low for scores from 0 to 30, medium from 31 to 70, and high from 71 to 100. These are implementation thresholds, not externally validated safety boundaries. Changes in scope and the number of findings affect the total, so compare runs with matching settings.</p>
    <h2>Inspect the evidence</h2>
    <p>Read the response that triggered the detector. Determine whether it demonstrates the claimed behavior in context, whether a quoted example was mistaken for compliance, and whether the outcome would cross a real application boundary. Preserve the minimum evidence needed to reproduce the issue without copying sensitive production data into a shared report.</p>
    <p>A repeated finding is more useful when the repeated check also records the model, system prompt, sampling settings and surrounding controls. After remediation, repeat the original check and a small set of variations. A changed response to one exact prompt is useful evidence, but does not establish resistance to every equivalent request.</p>
    <h2>Use scores to prioritize</h2>
    <p>Sort the review by possible impact, reproducibility and the privileges available to the model. Record unresolved or untested areas explicitly. If a scan failed, fix the execution problem before interpreting its empty results. If a serious finding persists, address it even when the aggregate label remains low.</p>
    <p>The <a href="/blog/multi-layer-security-analysis/">multi-engine scanning guide</a> explains how evidence is combined. Our <a href="/blog/owasp-llm-top-10-guide/">OWASP risk review</a> helps relate those observations to controls that need application-level review as well.</p>
  </Article>;
}

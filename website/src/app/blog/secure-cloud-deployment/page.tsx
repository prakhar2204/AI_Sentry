import { Article } from '@/components/Article';
import { pageMetadata } from '@/lib/metadata';

const title = 'From scan to cloud deployment';
const description = 'Review model settings, costs, official cloud sign-in and deployment prerequisites for AWS, Azure and Google Cloud in SentryPhi.';
export const metadata = pageMetadata('/blog/secure-cloud-deployment/', title, description, true);

export default function DeploymentArticle() {
  return <Article title={title} description={description} slug="secure-cloud-deployment" category="Deployment">
    <p>A completed scan is one input to a deployment decision. You still need an appropriate serving configuration, a verified cloud account and permission to create the required resources. SentryPhi brings those decisions into a guided flow, with a review before provisioning begins.</p>
    <h2>Review the scan first</h2>
    <p>Read unresolved findings and check whether every requested category completed. Keep the report with the model and configuration it describes. If the deployed model, prompts or surrounding controls differ from the scan target, record the difference and decide which checks must be repeated.</p>
    <p>A recommendation identifies an action to review; it does not prove that a control has been applied. Do not treat a low risk score as approval to expose an unauthenticated model endpoint. Our <a href="/blog/confidence-scoring/">guide to interpreting scores</a> explains the distinction between risk, confidence and coverage.</p>
    <h2>Choose the serving settings</h2>
    <p>Review the model size, memory requirements, expected concurrency, storage and region. The app’s recommended settings are a starting point that you can edit. Recheck the estimate after changing the configuration, especially when selecting accelerators or increasing the amount of always-on capacity.</p>
    <p>Provider estimates are approximate planning figures. Region, availability, usage duration, storage, network transfer and provider pricing can affect the bill. Compare like-for-like workloads, inspect the provider’s own pricing information and set a budget notification in the selected account before provisioning.</p>
    <h2 id="sign-in">Sign in with the provider</h2>
    <p>Select a provider and let SentryPhi check its official CLI. If a tool is missing, follow the installation or repair action. The initial check can take time, particularly when the provider tool starts for the first time. A successful tool check only confirms that the command can run; it does not sign you in.</p>
    <p>Start sign-in and complete the provider’s prompts in your system browser. SentryPhi waits for the official CLI flow, verifies the identity and attempts to bring the app forward. If your operating system keeps the browser in front, switch back and check the verified account rather than assuming that browser approval alone completed the connection.</p>
    <p>The official tools manage their local authentication caches in isolated provider configuration. SentryPhi does not ask you to paste tokens into the interface. This does mean authentication state can exist on the device through those tools; “browser sign-in” should not be interpreted as “no local credential cache”.</p>
    <h2>Confirm the right account</h2>
    <ul>
      <li><strong>AWS:</strong> verify the displayed identity, account and region. The <a href="https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html">AWS browser login guide</a> describes the permissions required for local-development sign-in. Signing in does not grant deployment permissions automatically.</li>
      <li><strong>Azure:</strong> choose an enabled subscription. A tenant-only login can succeed without providing a subscription in which resources can be created. See Microsoft’s <a href="https://learn.microsoft.com/en-us/cli/azure/authenticate-azure-cli-interactively">interactive Azure sign-in guide</a> for the account flow.</li>
      <li><strong>Google Cloud:</strong> select the intended project and verify billing. Google documents how to <a href="https://docs.cloud.google.com/billing/docs/how-to/verify-billing-enabled">check project billing status</a>. An account login alone does not enable paid compute.</li>
    </ul>
    <h2>Validate before provisioning</h2>
    <p>Review the generated plan and validation results. Confirm the target scope, model artifact and settings before selecting Deploy. The app rechecks identity because a session may expire between sign-in and deployment. Required permissions, regional capacity, quotas and provider policy can still prevent resource creation.</p>
    <p>If Google Cloud billing is missing or cannot be verified, the app keeps the plan available while you resolve the prerequisite in the provider console. Return and check again afterward. No app can bypass a provider’s billing rules. For other failures, use the reported stage and setup action before retrying.</p>
    <h2>Check and clean up resources</h2>
    <p>After a successful deployment, verify the endpoint with an approved test request and inspect the resources in the provider console. Confirm access controls, logs and expected usage. Do not assume that a failed deployment means no resources were created: review the provider state and remove anything no longer needed.</p>
    <p>Keep resource identifiers and ownership information with the deployment record. Stop or delete unused compute, and check retained storage and other dependencies separately. Reassess the model when its configuration changes. For an initial assessment, begin with the <a href="/blog/scan-llm-security-vulnerabilities/">LLM scanning guide</a>.</p>
  </Article>;
}

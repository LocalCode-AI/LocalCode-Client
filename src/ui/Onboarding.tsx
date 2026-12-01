import type { JSX } from "preact";
import { models, page, settings } from "../state/app";
import { startProjectChat } from "./actions";
import { Ghost } from "./Empty";
import { Icon } from "./Icon";
import { Roll } from "./motion";

/** Code with no project chat yet: pick a folder, and see which model will answer. */
export function Onboarding(): JSX.Element {
  const list = settings.value?.settings ?? [];
  const provider = list.find((s) => s.id === "provider")?.value;
  const url = list.find((s) => s.id === "url")?.value;
  const model = models.value?.current ?? list.find((s) => s.id === "model")?.value;

  return (
    <div class="empty onboarding">
      <Ghost word="LocalCode" />
      <h2 class="greeting"><span class="gw">Start</span> <span class="gw">your</span> <em class="gw">first</em> <span class="gw">project</span> <span class="gw">chat</span></h2>
      <p class="empty-line">A project chat works inside one folder. Pick the folder you want to work on.</p>
      <div class="empty-examples">
        <button type="button" class="button-primary" onClick={() => void startProjectChat()}>
          <Icon name="folder" /> <Roll>Choose a folder</Roll>
        </button>
      </div>
      {provider || model ? (
        <div class="onboarding-model">
          <dl>
            {provider ? <><dt>Server</dt><dd title={url}>{provider}</dd></> : null}
            {model ? <><dt>Model</dt><dd>{model}</dd></> : null}
          </dl>
          <button type="button" class="text-button" onClick={() => (page.value = "settings")}>Change</button>
        </div>
      ) : null}
    </div>
  );
}

# Plugin User Guide

This guide is for end users. It explains how to view, install, and manage plugins in DeepSeek-Chat-Enhanced.

## What plugins can do

dsc plugins extend the app's existing capabilities in the browser. Available capabilities include:

| Capability | What it means for users |
|:---:|:---:|
| Read the conversation list and conversation content | Plugins can read conversation titles, message text, and attachment descriptions |
| Rename conversations | Plugins can organize conversation titles according to rules |
| Subscribe to conversation switch events | Plugins can respond when you switch conversations |
| Show host notices | Plugins can display the app's unified notice bar |
| Save their own local settings | Plugins can save their own configuration locally in the browser |
| Adjust request parameters | Plugins can add parameters to one request before you send a message (sampling temperature, nucleus sampling, output limit, stop words, system prompt); values outside the allowed range are clipped by the engine |
| Read remote assets | Plugins can read text or byte assets over https from a URL (read-only, no cookies, with size limits and a timeout); the first time a plugin accesses a site, you are notified once |

Request parameter patches affect only how that one request is generated. They do not change content already saved in the conversation, and they do not send your messages anywhere else on your behalf. Plugins have a time budget of only 10 milliseconds to compute a patch; if they time out or fail, the request is sent with its original parameters.

Plugins cannot directly change the page layout or add buttons; any visible notices produced by plugins go through the app's existing notice bar and wording.

## Where to open the plugin panel

- In the expanded sidebar, the "Plugins" entry is in the navigation area above the conversation list.
- On desktop, when the sidebar is collapsed, the entry remains as a plugin icon in the narrow navigation rail on the left; the bottom of the same rail also has a Settings entry. Hovering the icon or focusing it with the keyboard shows the tooltip "Plugins". On mobile, the collapsed sidebar still uses a drawer and no narrow rail appears.

The plugin page replaces the conversation view in the main area. Click any conversation or click "New chat" to return to the conversation; clicking the "Plugins" entry again does not switch back. The plugin page has a header with a "Refresh" button and an "Add plugin" menu on the right, followed by two segmented tabs, "Installed" and "Plugin market", and the list below. There is no separate bottom install bar.

| Entry | Content |
|:---:|:---:|
| Installed | Plugin name, version, enable switch, source verdict, status tags, and the "More" menu |
| Plugin market | The plugin list read from the plugin index; you can refresh the index and install directly |
| Add plugin → Install from URL | Header menu item; selecting it expands the URL install panel above the list, with the "Plugin artifact URL" input box and the "Install" and "Cancel" buttons |
| Add plugin → Install from local file | Header menu item; selecting it opens the offline package file picker directly, and after you choose a file the "Install plugin from file" dialog opens |

## How to install a plugin from a URL

1. Open the plugin panel.
2. Open the "Add plugin" menu in the header and choose "Install from URL"; the URL install panel expands above the list.
3. Paste the plugin artifact URL into the "Plugin artifact URL" input box. The URL must start with `https://`; loopback addresses may use `http://localhost`, `http://127.0.0.1`, or `http://[::1]`. All other schemes and hosts are rejected, and a notice below the input box says the URL is invalid.
4. Click "Install". On success, the app shows "Plugin installed", and the plugin is enabled automatically.
5. In "Installed", confirm that the plugin's enable switch is on.

The plugin information needed for installation comes from the manifest bundled with the artifact; you do not need to fill it in separately.

If installation reports that the plugin artifact URL cannot be fetched, the app also checks the removed-plugin lists published by each plugin source:

| Case | Message |
|:---:|:---:|
| The link points to a plugin that the source has removed | This plugin is no longer supported by that plugin source; please look for other sources |
| The plugin is not in any list | This plugin cannot be found; check the link |
| None of the lists can be reached | The original installation failure message is shown, with no conclusion drawn |

A removed-plugin result does not delete any local installation record or plugin data; whether to keep them is up to you.

Installing from a URL and installing from a local offline package share the same limit: a single artifact must not exceed 2 MB. The limit comes from the need to store the code text in IndexedDB: unusually large artifacts would take up storage quota, and the limit is the same for online and local installs. If the limit is exceeded, installation is rejected and you are told to trim the artifact and repackage it.

Installation records are kept locally in the browser and restored automatically the next time you open the page. Restoration uses the plugin code saved locally at install time and does not access the artifact URL again. If that code cannot be loaded, the plugin is shown as "Failed to start", without affecting other plugins or use of the page.

## How to install a plugin from a local file

1. Open the plugin panel.
2. Open the "Add plugin" menu in the header and choose "Install from local file", then choose an offline package file. The file picker accepts one file at a time and only `.zip` and `.tgz`.
3. In the "Install plugin from file" dialog that appears, check the file, plugin name, version, author, license, signature state, and whether it is already installed.
4. Click "Confirm install". On success, the app shows "Plugin installed", and the plugin is enabled automatically.

Offline packages come in two formats:

| Format | Artifact location | Notes |
|:---:|:---:|:---:|
| zip | Package root directory | The root directly contains `meta.json` and `plugin.js`, with optional author signatures `plugin.js.author.sig` and `author_pub.pem` |
| npm package (`.tgz`) | `package/dist/` | Only the artifact under this directory is installed; everything else under `package/` is ignored |

Before installation, the following checks run in order. If any check fails, the remaining checks stop immediately, the reason is shown in the confirmation dialog, and no system dialog is shown:

| Check | Message on failure |
|:---:|:---:|
| The package must contain `meta.json` and `plugin.js` | Says which file is missing |
| Plugin code does not exceed 2 MB | Says the limit is exceeded and asks you to trim the artifact and repackage it |
| `meta.json` is valid UTF-8 text | Says the manifest content is invalid |
| `meta.json` can be parsed, `name`, `version`, and `author` are non-empty, and `version` consists of three numeric segments | Says the manifest content is invalid |
| When `dependencies.dsc` is present, its value must be a single-segment version range | Says the manifest content is invalid |
| `plugin.js` is restorable UTF-8 text | Says the offline package cannot be parsed |
| When the package contains both `plugin.js.author.sig` and `author_pub.pem`, the signature is verified as agreed | Says signature verification failed; you can still confirm installation |

Signatures and risks:

- When the package includes signature material, the plugin code is verified before installation and every time the page is opened. If verification fails, you are notified, but installation and startup are not blocked; decide for yourself whether to keep using the plugin.
- A package without signature material can still be installed, but the "Signature" row in the "Install plugin from file" dialog shows "No signature provided" and reminds you to install only offline packages from sources you trust. After installation, the "Installed" card does not show a separate signature state; the source verdict for a local offline package is "Installed locally". Without a signature, you cannot confirm whether the plugin's code has been modified.
- Offline packages do not go through the plugin market and have no source trust verification. Install only offline packages that you packaged yourself or obtained from a trusted author.
- If a plugin with the same id is already installed, it is not overwritten; uninstall it in "Installed" first.
- Uninstalling does not delete the plugin's local data; reinstalling a plugin with the same id can still read the data written previously.

## Plugin signature states

The plugin code signature is verified before installation and every time the page is opened. There are three possible results; the table below shows the text in the "Signature" row of the "Install plugin from file" dialog:

| Result | What the dialog shows |
|:---:|:---:|
| Passed | "Signed and verified" |
| No signature provided | "No signature provided", with a notice that the code cannot be checked after installation and that you should install only offline packages from sources you trust |
| Verification failed | "Signature check failed", with a notice to decide for yourself whether to continue; the plugin can still be installed and started |

The cards in the "Installed" list do not show a separate signature state; for a local offline package the source verdict is "Installed locally", and local packages do not take part in source verification.

A signature can only prove that a file matches what the signer signed at signing time; it cannot prove that the signer is trustworthy. To check whether a source is trustworthy, see the "Trusted", "Untrusted", and "Not listed" labels in "Plugin market". For the signature system and verification flow, see [Trust chain and PKI signatures](../develop/basic/trust-chain.md).

The source verdict and the signature state are independent of each other. The source verdict is shown below the plugin name and is given in four tiers, with a short one-sentence reason following the verdict (when the text wraps to the next line on a narrow screen, the verdict still comes first). When both the certificate chain and signature verification pass, the verdict is "Source confirmed"; when the source is not registered in the official list, a neutral "Not registered in the official list" note is added. When verification was performed and did not pass, the verdict is "Source verification failed", with the reasons "the certificate chain did not verify", "the certificate has been revoked", or "the signature does not match the artifact". When there is no verifiable signature material or the source is entirely unknown, the verdict is "Source unconfirmed", with the reason "no verifiable signature material"; when the trust list registers a certificate but the file is missing, the reason is instead "the source certificate is missing". Local offline packages are "Installed locally" and do not take part in source verification. The details page shows the same verdict and reason line.

## How to enable, disable, and uninstall

Each plugin card in the "Installed" list has an enable switch and a "More" menu (the ellipsis button) on its right. Switching it on enables the plugin: enabling runs the plugin's startup logic again. Switching it off disables the plugin: disabling immediately revokes the plugin's capabilities and event subscriptions. When dependencies are not satisfied, the enable switch is greyed out and hovering explains which id is missing; disabling is rejected while any enabled plugin still depends on it.

The "More" menu offers the following actions depending on the situation:

| Menu item | Effect |
|:---:|:---:|
| Details | Opens the plugin's details page, showing the source verdict and configurable options |
| Logs | Shows the most recent logs written by the plugin, up to 100 entries, and the time they were read |
| Check for updates | Checks the source for updates and reports "Update available" or "Up to date"; when a newer version is available, "Update available" is added to the menu |
| Update available | Appears when a newer version is available on the source. Selecting it replaces the right end of the card with "Confirm update" and "Cancel"; click "Confirm update" within 3 seconds to proceed. The old record is uninstalled first and then the new version is installed; the plugin's local data is kept |
| Reinstall | Appears when an installation record from before an upgrade lacks the new verification fields. Selecting it replaces the right end of the card with "Confirm reinstall" and "Cancel"; click "Confirm reinstall" within 3 seconds to proceed. The current record is uninstalled first and then the same version is reinstalled; the plugin's local data is kept |
| Uninstall | Selecting it replaces the right end of the card with the red "Uninstall" and "Cancel" buttons; click "Uninstall" again within 3 seconds to proceed. It is rejected while any enabled plugin depends on it, in which case you must disable the dependents first |

If no confirmation is made within 3 seconds, the enable switch and the "More" menu return. Installation records from before an upgrade do not have the new verification fields. For such plugins, next to the source verdict the app shows "This plugin was installed by an older version; reinstall it to get full source confirmation", and the "More" menu also offers "Reinstall".

The enable switch and status tags show the state of a plugin:

| Indicator | Meaning |
|:---:|:---:|
| Enable switch on | Enabled and activated successfully |
| Enable switch off | Disabled; capabilities and event subscriptions have been revoked |
| Failed to start | Threw an error or timed out while being enabled; check the logs to diagnose |
| Not started | Registered but not activated |

## Dependencies

A plugin can declare dependencies on other plugins in its manifest. Dependencies take effect at all four points: installation, enabling, disabling, and uninstalling. The "Installed" list always shows the current state with two badges:

| Badge | Meaning | Effect |
|:---:|:---:|:---:|
| Missing dependency | A plugin it depends on is not installed or not enabled | The enable switch is greyed out and hovering explains which id is missing; enabling has no effect in this case and the plugin stays disabled |
| Blocked by dependents | An enabled plugin depends on it | Both disabling and uninstalling are rejected; disable the dependents first |

When a dependency is disabled, uninstalled, or fails to start at runtime, plugins that depend on it are automatically disabled with a notice, and the reason is likewise shown below the plugin name. As a result, there is no state in which a plugin is running while a dependency is unavailable.

## Internal plugins, external plugins, and host capabilities

The plugin list on the "Installed" tab has two groups:

- "Installed plugins": installed ordinary plugins. Each card shows the plugin name, version, enable switch, source verdict, status tags, and the "More" menu.
- "Internal plugins": internal plugin entries from the built-in internal source catalog that are not installed yet. Each entry shows its name and plugin id, with its available version when present, and a "Not installed" tag; the off switch on the right has the accessible name "Install". Turning the switch on installs the plugin; after a successful installation it is enabled automatically and moves to "Installed plugins". Internal plugins that are already installed are not listed in this group. If the catalog fails to load, the group shows "The internal plugin catalog did not load", the failure reason, and "Retry".

`dsc-market` is a host capability loaded by the plugin engine and provides data for the "Plugin market" tab; it is not an ordinary plugin entry and appears in neither "Installed plugins" nor "Internal plugins". `dsc-core` and `dsc-plugin-engine` are host-side base modules and are likewise not listed as plugins.

After installation, internal plugins show the source "Same-origin"; like plugins from other online sources, they can be disabled and uninstalled, and their enable state is restored according to your choice.

| Item | Internal plugins | External plugins |
|:---:|:---:|:---:|
| Source shown as | "Same-origin" after installation | "Curated" or "External" after installation; those installed from a local file show "Local" |
| Installation | Listed in "Internal plugins" while not installed; turning on the switch installs the plugin | Install from URL, from the Plugin market, or from a local file |
| Uninstall | Available from "More" after installation | Available from "More" |
| Default state | Shows "Not installed" before installation; enabled automatically after installation, then restored according to your choice | Enabled immediately after installation; afterwards restored according to your choice |

External plugins cannot use engine capabilities to read arbitrary external web pages: only the host capability `dsc-market` can read web pages through the engine, so that plugins cannot send page data to arbitrary addresses. External plugins have a narrower channel: read remote assets from a URL, only `https`, only GET, no cookies or custom request headers, and with size limits and a timeout. Network requests from `dsc-market` are likewise restricted: only `https` requests and no cookies. The plugin code itself still runs in the page and may make network requests on its own; making network requests on its own does not conform to the plugin specification, and compliant plugins obtain data only through the host's network capabilities. For the risks, see "Security notes" below. For specific limits, see the [dsc plugin development specification](../develop/basic/plugin-develop-spec.md).

## Allowing LAN http provider endpoints

The "General" section of Settings contains an option called "Allow LAN http provider endpoints", which is off by default. It determines whether the provider endpoints declared by plugins may use LAN http addresses:

| Switch state | Base URLs allowed as provider endpoints |
|:---:|:---:|
| Off (default) | Any host over `https://`, plus the loopback addresses `http://localhost`, `http://127.0.0.1`, and `http://[::1]` |
| On | In addition to the above, accepts private network ranges (such as `192.168.1.10` and `10.0.0.5`) and http addresses on other non-loopback hosts |

This switch affects only base URL validation for provider endpoints. Plugin installation sources, plugin market sources, and asset reads still reject LAN http under the original rules and are unaffected by it.

Browsers may block mixed content: when the page is https, requests to LAN http addresses are blocked outright by the browser, so they can only be used for local development or on http pages. LAN endpoints that have already been registered while the switch is on will fail their requests when the switch is turned off because the base URL is no longer available; they can be used again only after it is turned back on. The app does not generate or replace certificates for such addresses.

## Security notes

- Plugins are scripts running in the current page and share its origin. The capability layer limits what plugins can obtain through engine interfaces, but plugin code may still directly read data accessible to the page, including the API Key and conversation content stored in the browser.
- Install only plugins from sources you trust. Before installing, check the domain and author of the artifact URL; if you are unsure, do not install it.
- The plugin market lists community works; being listed does not mean a security review has passed.
- Plugins installed from a local file do not go through the market or source verification. A signature only proves that the plugin code in the package matches what the signer signed; it does not prove that the signer is trustworthy.
- If you notice unusual behavior, uninstall the plugin immediately and change your API Key; conversation content that has already leaked cannot be taken back.
- Before uninstalling, you can open "Logs" from the "More" menu first to confirm what the plugin actually does.

## Uninstalling and plugin local data

A plugin's own data is saved locally in the browser, with a total limit of 64KB per plugin.

| Action | Effect on plugin data |
|:---:|:---:|
| Disable | Kept |
| Uninstall | Kept. Uninstalling removes only the plugin itself and its installation record; local data stays in the browser |
| Clearing in Settings → Data | Deletes the local data of the specified plugin or of all plugins |
| Clearing site data or browser storage | Deleted |

The inline confirmation for uninstalling states "Uninstalling does not delete the local data of the plugin." After uninstalling, if any local data is left, the UI notes that it can be cleared in Settings → Data. When a plugin with the same id is reinstalled, it can still read the data written previously.

## Further reading

- [User guide index](index.md)
- [dsc plugin development specification](../develop/basic/plugin-develop-spec.md)

[简体中文](first-use.md) | [English]

# First-time Use Guide

This guide explains how to finish model setup when you open DeepSeek-Chat-Enhanced for the first time, test connectivity, handle failures, and switch to a registered compatible endpoint. For installing and managing plugins, see the [plugin user guide](plugins.en-US.md).

## Before you start

- Default path: a DeepSeek API Key. Unless the main chat provider endpoint is enabled, chat requests go to the DeepSeek API service and need your own API Key to generate replies.
- Optional path: a registered compatible endpoint. You can install and enable a plugin that provides compatible endpoints, such as [dsc-provider-switch](plugins.en-US.md), enter the endpoint address and API Key in its plugin settings, then return to the host's model setup to select and test it.
- A network connection that can reach the model service you choose.

## Get a DeepSeek API Key

1. Open the [DeepSeek platform](https://platform.deepseek.com/api_keys).
2. Sign in or sign up as prompted, create an API Key, and copy the complete value.

API Keys are issued and managed by the DeepSeek platform. DeepSeek-Chat-Enhanced does not provide accounts, keys, or paid services.

## Billing

- Using DeepSeek calls its API service and consumes quota or balance in your DeepSeek account; billing follows the rules described by the DeepSeek platform.
- A compatible endpoint bills and limits usage under that service's own rules; this app does not provide quota.
- These charges apply directly to the corresponding service account and do not go through omds-chat.
- To top up DeepSeek, open the [DeepSeek platform top-up page](https://platform.deepseek.com/top_up).

## First open and model setup

- When you open the page for the first time with neither a saved DeepSeek API Key nor a usable provider route, the app opens the "Connect a model to start chatting" window. Existing usable credentials do not trigger repeated prompts.
- The window puts the DeepSeek API Key, registered compatible endpoints, connectivity tests, failure reasons, and repair hints in one flow. Settings → Model setup opens the same configuration.
- DeepSeek key: paste the API Key and click Test and save. The app tests it with the models list endpoint and saves it only after the test passes. On failure, the area below the input shows the reason, a repair hint, and redacted details. A saved key can be retested with Test connection.
- Compatible endpoints: the available registered candidates are listed below. After choosing an endpoint, you can load its model list and pick a model or enter a model id manually, then click Test endpoint connection. The test sends a very short text generation request through the host to the selected endpoint and may consume a small amount of quota; the result only represents this test.
- A connectivity test does not turn the main chat provider endpoint on or off and never reroutes chat silently. Main chat switches to the endpoint only after you explicitly turn on the switch in the Main chat provider endpoint area with an active endpoint and model selected. Turning the switch off restores the built-in DeepSeek connection.
- If the window has been closed, or you want to change the configuration later, use the settings entry or go to Settings → Model setup. The Change API Key action on an invalid-key chat notice opens here too. If the page is reopened without usable credentials, sending a message opens the window again.
- You cannot send messages without a saved DeepSeek API Key or an enabled usable provider endpoint. Attachments still require a DeepSeek API Key; the current main chat provider endpoint supports plain text only and does not support attachments, Smart search, or usage accounting; reasoning returned by the endpoint is still shown. When a reply stops or fails, arrived text and reasoning are kept so you can regenerate, and replies with arrived text can use Continue generation. Provider endpoints do not support native prefix continuation: Continue generation resends the arrived text as context, so the reply may repeat itself or change style. The first non-empty title comes from the endpoint or is generated locally from the first line of the question.

## Recommended: dsc-provider-switch

First-run model setup recommends `dsc-provider-switch`. It registers compatible endpoints with the host and provides plugin settings for endpoint API keys and an optional custom baseUrl.

1. Click Open plugin panel in the setup, find `dsc-provider-switch` under Internal plugins, then install and enable it. The app does not install, enable, or upgrade it automatically.
2. In Installed, open the plugin details and fill in the API keys, baseUrl values, and enable switches for the built-in or custom compatible endpoints you need.
3. Return to Settings → Model setup, choose the newly registered OpenAI-compatible endpoint, pick a model from the endpoint model list or enter a model id manually, and test it. Rerouting is still controlled by the host's Main chat provider endpoint switch; the plugin's own preferred endpoint does not rewrite the host routing setting.

The host currently lists only OpenAI-compatible (`openai-chat`) endpoints that declare plain text generation (`text.generate`) as main chat candidates. Anthropic-format endpoints or endpoints that only declare a models list do not appear in the candidates. A dropdown model list is available only when the endpoint also declares `models.list`; if it is undeclared or loading fails, you can still enter a model id manually.

## Where credentials are stored and security

- The DeepSeek API Key is stored only in the local storage of the current browser; switching browsers, clearing site data, or changing devices requires entering it again. Compatible endpoint API keys are saved by the host through plugin settings and are not shown in the model setup candidate list.
- Exporting chat history does not include the API Key; an exported chat file cannot be used to restore the API Key.
- Plugins run inside the current page and may read the API Key and chat content saved in the browser; install only plugins from sources you trust, and uninstall a plugin and change your API Key if you notice anything unusual. See the security notes in the [plugin user guide](plugins.en-US.md) for details.
- Do not share your API Key with others or write it into public content. Details in failure notices are redacted first and never echo the complete API Key.

## How to continue when a connection test fails

| Situation | What to do |
|:---:|:---:|
| The DeepSeek platform does not open, or you cannot get an API Key for now | Close the first-run window for now; enter it later in Settings → Model setup, or install and configure a compatible endpoint first. You cannot send messages without usable credentials. |
| The app says the API Key is invalid or lacks access | Check that the complete value was copied with no extra spaces; if needed, create a new DeepSeek API Key on the platform and test again. |
| The app reports a network failure or the test times out | Check your network connection, proxy, or firewall and try again. For a compatible endpoint, also check the Base URL, browser cross-origin restrictions, and whether the endpoint is reachable. |
| The endpoint has no API Key configured, its address changed, or the key was rejected | Open the plugin panel → Installed → the plugin details, enter or correct the API Key for the current endpoint address, and test again. |
| No candidates are available, or the selected endpoint is unavailable | Make sure `dsc-provider-switch` or another plugin that provides compatible endpoints is installed and enabled; choose again in Settings → Model setup. Main chat does not silently fall back to another endpoint. |
| The endpoint response does not match the compatible protocol, or the model is not found | Check the Base URL, protocol format, and model id, and make sure the endpoint supports OpenAI-compatible streaming text generation and the model is available. |
| The account balance is insufficient or requests are rate limited | Top up with the corresponding service or try again later; if it still fails, check that service's status and rate limits. |
| The test passed but chat still uses DeepSeek | Testing never reroutes chat. In the Main chat provider endpoint area, confirm that an endpoint and model are selected and explicitly turn on Enable experimental provider endpoint. |

## Exporting and importing user preferences

Settings → Data provides export and import for user preferences, separate from model setup and chat history.

- Exported scope: theme, interface language, location, read-aloud voice, DeepThink, Smart search, and the Allow LAN http provider endpoints switch. The API Key, chat history, plugins or their data, asset packages, provider endpoint settings (including custom addresses and keys), and other interface state (such as whether the sidebar is collapsed) are not included.
- File format: versioned JSON whose top level allows only `format` (value `dsc-user-preferences`), an integer `version` (currently `1`), and a `preferences` object; any other top-level field rejects the whole file. The `preferences` object must contain all seven fields above and no other fields.
- Import rules: after you choose an exported file in Settings → Data, the app validates the format, version, and every field, then lists in place which preferences confirming will overwrite. Only clicking Import writes all seven preferences and overwrites the current settings; Cancel or letting the confirmation wait expire leaves all current settings unchanged. A file that fails validation is never partially applied.
- Version compatibility: this version accepts only files with `version` set to `1`. Files exported by a newer version are rejected with a notice and do not change current settings. Importing never reads or changes the API Key, chat history, plugins, asset packages, provider endpoint settings, or other local data.
- Location follows the existing browser-language rules on import: a Chinese browser keeps the province and city for a CN location and otherwise does not keep it; a non-Chinese browser keeps only the region.

## Full export and import

Settings → Data also provides Full export (without keys) and Full import for backing up and restoring a broader set of non-secret data. The user preference export and import in the previous section handles only the seven preferences; do not confuse the two.

- Exported scope: chats, images, the seven user preferences, non-secret host configuration, the installed plugin list and code, plugin data and settings, and humanization assets. A full import restores this scope; to restore only preferences, use the preference import in the previous section.
- Keys excluded: export does not read API Keys or endpoint credentials and does not write them into the backup. There is currently no encrypted key export; a backup cannot be used to migrate or restore these keys.
- Trusted sources: a full backup may contain plugin data and settings, which may include sensitive content saved by plugins; restored plugin code should also come only from a trusted source. Import only backups you trust.
- Import and rollback: after you choose a backup, the app validates it in chunks and, only after validation passes, asks you to confirm overwriting current data. Nothing is written until you confirm; cancelling the confirmation does not import. If writing fails, the app performs a compensating rollback to restore the data from before the import.
- Refresh after restore: restored installed plugins and humanization assets require a page refresh to load; do not assume they are loaded before refreshing.

## Next steps

After the DeepSeek key passes its test and is saved, return to the chat and send a message. If you switch to a compatible endpoint, make sure you explicitly turned on rerouting in the Main chat provider endpoint area and that its test passed. To install or manage plugins, see the [plugin user guide](plugins.en-US.md).

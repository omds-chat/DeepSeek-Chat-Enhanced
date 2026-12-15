[简体中文](first-use.md) | [English]

# First-time Use Guide

This guide explains how to enter your DeepSeek API Key when you open DeepSeek-Chat-Enhanced for the first time, why you need it, how billing works, and how to continue when something goes wrong. For installing and managing plugins, see the [plugin user guide](plugins.en-US.md).

## Before you start

- A DeepSeek API Key. The current version sends chat requests to the DeepSeek API service, so you need your own API Key to generate replies.
- A network connection that can reach the DeepSeek API.

## Get an API Key

1. Open the [DeepSeek platform](https://platform.deepseek.com/api_keys).
2. Sign in or sign up as prompted, create an API Key, and copy the complete value.

API Keys are issued and managed by the DeepSeek platform. DeepSeek-Chat-Enhanced does not provide accounts, keys, or paid services.

## Billing

- Using DeepSeek-Chat-Enhanced calls the DeepSeek API service and consumes quota or balance in your DeepSeek account; billing follows the rules described by the DeepSeek platform.
- These charges apply directly to your DeepSeek account and do not go through omds-chat.
- To top up, open the [DeepSeek platform top-up page](https://platform.deepseek.com/top_up).

## First open and entry

- When you open the page for the first time and the browser has no saved API Key, the app automatically opens the "Enter your DeepSeek API Key" window.
- Paste the copied API Key into the input box and click Confirm; the app first verifies the key with the models list endpoint, then saves it and closes the window.
- If the window is already closed, or you want to change the API Key later, go to Settings → Data to enter or edit it; if the page still has no API Key after reopening, sending a message opens the window again.
- Without an API Key you cannot send messages or upload attachments.

## Where the key is stored and security

- The API Key is stored only in the local storage of the current browser; switching browsers, clearing site data, or changing devices requires entering it again.
- Exporting chat history does not include the API Key; an exported chat file cannot be used to restore the API Key.
- Plugins run inside the current page and may read the API Key and chat content saved in the browser; install only plugins from sources you trust, and uninstall a plugin and change your API Key if you notice anything unusual. See the security notes in the [plugin user guide](plugins.en-US.md) for details.
- Do not share your API Key with others or write it into public content.

## How to continue when getting or entering the key fails

| Situation | What to do |
|:---:|:---:|
| The DeepSeek platform does not open, or you cannot get an API Key for now | Close the first-run window for now; later, enter the key again in Settings → Data, or reopen the page and follow the prompt when you send a message. You cannot send messages without an API Key. |
| The app says the API Key is invalid | Check that you copied the complete value with no extra spaces at either end; you can also create a new API Key on the DeepSeek platform and try again. |
| The app says the network request failed | Check your network connection and try again; you can close the window first if the network is not available. |
| The app says verification failed and shows a reason | Follow the reason to check your API Key and DeepSeek account status, or try again later; if it still fails, create a new API Key on the DeepSeek platform and enter it. |
| A chat shows insufficient account balance | Top up on the DeepSeek platform and try again. |

## Exporting and importing user preferences

Settings → Data provides export and import for user preferences, separate from the API Key and chat history.

- Exported scope: theme, interface language, location, read-aloud voice, DeepThink, Smart search, and the Allow LAN http provider endpoints switch. The API Key, chat history, plugins or their data, asset packages, provider endpoint settings (including custom addresses and keys), and other interface state (such as whether the sidebar is collapsed) are not included.
- File format: versioned JSON whose top level allows only `format` (value `dsc-user-preferences`), an integer `version` (currently `1`), and a `preferences` object; any other top-level field rejects the whole file. The `preferences` object must contain all seven fields above and no other fields.
- Import rules: after you choose an exported file in Settings → Data, the app validates the format, version, and every field, then lists in place which preferences confirming will overwrite. Only clicking Import writes all seven preferences and overwrites the current settings; Cancel or letting the confirmation wait expire leaves all current settings unchanged. A file that fails validation is never partially applied.
- Version compatibility: this version accepts only files with `version` set to `1`. Files exported by a newer version are rejected with a notice and do not change current settings. Importing never reads or changes the API Key, chat history, plugins, asset packages, provider endpoint settings, or other local data.
- Location follows the existing browser-language rules on import: a Chinese browser keeps the province and city for a CN location and otherwise does not keep it; a non-Chinese browser keeps only the region.

## Next steps

After the key is entered and verified, return to the chat and send a message to start chatting. To install or manage plugins, see the [plugin user guide](plugins.en-US.md).

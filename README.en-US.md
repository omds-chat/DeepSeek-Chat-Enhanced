<div align="center">

# DeepSeek-Chat-Enhanced

[简体中文](README.md) |
[English]

</div>

> [!IMPORTANT]
> This repository is an enhanced fork of DeepSeek's official [Chat-Demo](https://github.com/deepseek-ai/chat-demo/), maintained by the community and not directly affiliated with DeepSeek.

DeepSeek's officially open-sourced repository [Chat-Demo](https://github.com/deepseek-ai/chat-demo/) is a static chat demo powered by the DeepSeek API. No application backend is required: the browser connects directly to the configured API service.

This is a fork of [deepseek-ai/Chat-Demo](https://github.com/deepseek-ai/chat-demo/) that integrates some enhanced features from dsh, making your chat experience friendlier.

This branch adds the following **feature enhancements** to the source repository:

1. Following the philosophy of [DeepSeekRuntime](https://github.com/deepseek-ai/deepseek-harness), "Everything is a Plugin.", it introduces a plugin system and defines a unified plugin specification.
2. The following base plugins are built in:

| Plugin | Description |
|:---:|:---:|
| `dsc-core` | dsc core, runs the basic services of Chat-Demo |
| `dsc-plugin-engine` | dsc plugin engine, the middle layer that implements the plugin system |
| `dsc-market` | dsc plugin market, reads the external plugin index and feeds the plugin panel's Plugin market tab |
| Other same-origin plugins | See the [dsc-inner-plugin repository](https://github.com/omds-chat/dsc-inner-plugin) |

`dsc-market` is a host capability loaded by the plugin engine. It provides data for the Plugin market tab in the plugin panel but is not shown as an ordinary plugin entry and does not appear in any plugin list group; `dsc-core` and `dsc-plugin-engine` are host-side base modules and are likewise not listed as plugins.

We follow some of the design philosophy and repository conventions of [DeepSeekRuntime](https://github.com/deepseek-ai/deepseek-harness), but made some **necessary changes** for the chat scenario. See the [DSC vs DSH differences](docs/intro/dsc-diff-dsh.md).


## Try it online

Click [try it online](https://omds-chat.github.io/chat/) to use it, or download the archive from [Releases](https://github.com/omds-chat/DeepSeek-Chat-Enhanced/releases), extract it, and double-click `index.html` to use it locally without installation or a build.

For first-time setup, API key acquisition, entry and billing notes, and user preference export and import in Settings → Data, see the [first-use guide](docs/user/guide/first-use.en-US.md).

Note that we only provide the creation, display, and distribution of **static web pages (no agent capabilities)** and a few necessary plugins (the same-origin plugins above). We **do not provide any** paid services or backend services. In addition, we also list some external plugins made by community developers; introducing those plugins is at the user's **own judgment and risk**, so make sure you only introduce plugins you **trust**.

> [!WARNING]
> Note: Using DeepSeek-Chat-Enhanced and its online page still depends on a model API service and incurs charges, but these fees do not go into omds-chat's wallet.<br>
> Unless you subscribe to a Token Plan, use a channel with free quota, or have sufficient budget, do not use DeepSeek-Chat-Enhanced casually, to avoid unexpected charges.

> [!CAUTION]
> Protect your API key, because it is stored and exposed directly in browser storage.<br>
> Do not enable any plugin of unknown or untrusted origin, to prevent your API key and conversation content from leaking.<br>
> Plugins provided by [omds-chat/dsc-inner-plugin](https://github.com/omds-chat/dsc-inner-plugin) will not attempt to leak your credentials or data.<br>
> Plugins listed by [awesome-dsc-plugin](https://github.com/omds-chat/awesome-dsc-plugin) may have review omissions; verify their origin and safety before use.<br>
> If you encounter a malicious plugin, you can [submit an issue](https://github.com/omds-chat/awesome-dsc-plugin/issues/new), [contact awesome-dsc-plugin](mailto:JularDepick@gmail.com?subject=Malicious%20plugin%20report), or even [contact omds-chat directly](mailto:JularDepick@gmail.com?subject=Malicious%20plugin%20report) to report it and request removal. But we cannot recover your losses; remove the malicious plugin promptly and update your API key.


## Plugin panel

The plugin panel is where plugins are managed inside the app, and it takes over the main area: in the expanded sidebar, the Plugins entry sits in the navigation area above the conversation list, and clicking it switches to the plugin page; to return to the chat, click any conversation or New chat (clicking the Plugins entry again does not switch back). On desktop, when the sidebar is collapsed, the entry remains as the plugin icon in the narrow navigation rail on the left; the bottom of that rail also has a Settings entry, and hovering over the icon or focusing it with the keyboard shows its tooltip. On mobile, the collapsed sidebar still uses a drawer.

| Tab | Purpose |
|:---:|:---:|
| Installed | Lists each plugin's name, version, state, and source, and provides enable, disable, uninstall, and log viewing |
| Plugin market | Reads the plugin index and lists installable plugins, and can refresh the index or install directly |

The Add plugin menu in the page header provides two install entries: Install from URL expands the URL install panel above the list and takes the `https` address of a plugin artifact, reading the manifest from the `manifest` export bundled with the artifact; Install from local file takes an offline package and opens the Install plugin from file dialog, which shows its name, version, author, and signature state for confirmation before installing.

Install records and enable states are stored in browser storage and restored the next time the page loads. A plugin from an online source shows Update available when a newer version exists, and can be updated from the panel.

For end-user instructions, see the [plugin user guide](docs/user/guide/plugins.en-US.md).


## Plugin market

The browser-facing plugin collection list is now available at the [awesome-dsc-plugin online collection](https://omds-chat.github.io/awesome-dsc-plugin/); for curation notes and inclusion scope, see the [awesome-dsc-plugin repository](https://github.com/omds-chat/awesome-dsc-plugin).

Same-origin plugins are collected in the [dsc-inner-plugin repository](https://github.com/omds-chat/dsc-inner-plugin); its Pages address is used only as the plugin market data base URL and has no browser-facing home page.

For plugin submission, see [omds-chat/awesome-dsc-plugin](https://github.com/omds-chat/awesome-dsc-plugin/).

Plugins listed in the market **must comply with** the [dsc plugin development specification](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-develop-spec.md).

Plugin sources follow a certificate-based signature scheme: each source holds a signing certificate issued by the omds-chat root certificate, plugin artifacts and web artifacts carry that signature, and the browser verifies it when installing, when starting a plugin, and when the page loads. A plugin author may also sign the same plugin with their own private key, and that signature exists alongside the source signature.

A source's trustworthiness is proven by the certificate chain, and the plugin market, the plugin panel, and the web runtime all verify the same certificates, with no separate collection trust signature. When verification fails you only get a warning: the install or the page still works, so decide for yourself whether to continue.

See [trust chain and PKI signatures](docs/user/develop/basic/trust-chain.md) for the signing tools, revocation, and private key boundaries.


## Certificate and trust data

The `certs/` directory is the single source of public certificates and public keys:

```
certs/
├── ds-chat/             # root certificate and root public key
├── ds-chat-pages/       # EEC certificate and public key for page signing
├── dsc-inner-plugin/    # EEC certificate and public key of the same-origin plugin collection
├── awesome-dsc-plugin/  # EEC certificate and public key of a plugin collection; every collection gets one such source directory
├── manifest.json        # plugin collection certificate registry
└── schemas/             # JSON Schemas and index notes for the above (see certs/schemas/README.md)
```

- Private keys are not in this directory: the root private key stays in the organisation's offline signing environment, and EEC private keys stay in each collection's CI secrets.
- Each source directory also holds that source's certificate public key `<source id>-eec-secret.pub`; `ds-chat/` additionally holds the root public key `ds-chat-root-ca-secret.pub`.
- Plugin author public keys belong to each plugin collection and are not placed here.
- Trust data for the page and for plugins is taken from `certs/` only: CI copies it verbatim into the parallel `certs` branch, and the published layout matches `certs/`; the trust manifest `index.json` lives in the parallel `trusted-manifest` branch.
- The build embeds `certs/ds-chat/ds-chat-root-ca.crt` into the artifact; an offline run cannot fetch the online copy, so the embedded root certificate is what makes offline use possible.


## Building plugins

Every dsc plugin is an independent project during **development**. You can write the plugin logic in **any programming language**, as long as the **built runtime artifact** conforms to the [**dsc plugin runtime specification**](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-runtime-spec.md) so the plugin is recognized and runs.

To keep plugins standardized and maintainable, and to make your plugin easier for others to use and build upon, we recommend developing plugins with the [dsc plugin template](https://github.com/omds-chat/dsc-plugin-template) provided by omds-chat.

Every dsc plugin is a `js script` conforming to the [dsc plugin runtime specification](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-runtime-spec.md) during **runtime**.

A plugin artifact can export a named `manifest`, so users do not need to supply one when installing from a URL; see the [dsc plugin runtime specification](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-runtime-spec.md) for the manifest fields and export forms, and [building a plugin from scratch](docs/user/develop/framework/build-a-plugin.md) for a minimal example.

A dsc plugin is loaded by `dsc-plugin-engine` and controls the whole Chat and its pages in a limited way through the standard interfaces provided by `dsc-plugin-engine`. Bypassing `dsc-plugin-engine` to interact with `dsc-core` directly is inappropriate; `dsc-plugin-engine` detects this behavior and raises an alert to the user.

See [build-a-plugin.md](docs/user/develop/framework/build-a-plugin.md).


## Copyright and license

Copyright &copy; 2026 omds-chat

See [COPYRIGHT](COPYRIGHT) for details.

New additions, modifications, and merges made on top of the source repository in this branch are licensed under [Apache-2.0](LICENSE) and distributed with the artifact.

Content from the source repository remains under the [MIT](LICENSE.deepseek) license and is distributed with the artifact. Third-party dependencies and plugins follow their respective licenses.


## Security policy

See the [security policy document](SECURITY.md).

Every code file of the web build is signed individually and verified silently at runtime; a failed check only shows a warning. See [web signature and runtime verification](docs/user/develop/basic/web-signature.md).


## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

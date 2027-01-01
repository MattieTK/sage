# Third-party notices

Sage’s own code uses the [MIT licence](LICENSE). Third-party software, typefaces and brand artwork keep their own terms.

## Browser application

Each production build writes `/licenses.txt` alongside the web assets. Keep this file with the corresponding build when distributing it. It contains the Sage licence, the dependency notices Vite collects from the JavaScript bundle, the webfont licences and the credit for the inline provider icon. The hosted Privacy Policy and Terms link to this file.

### Typefaces and icons

Sage loads the following webfonts from npm during the build. The [stylesheet](src/styles.css) also uses the filled version of the Tabler icon font. The [homepage](src/home/home.css) uses Newsreader.

| Asset | Source package | Attribution | Licence |
| --- | --- | --- | --- |
| [Space Grotesk](https://github.com/floriankarsten/space-grotesk) | `@fontsource/space-grotesk` | Copyright 2020 The Space Grotesk Project Authors | SIL Open Font License 1.1 |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | `@fontsource/jetbrains-mono` | Copyright 2020 The JetBrains Mono Project Authors | SIL Open Font License 1.1 |
| [Newsreader](https://github.com/productiontype/Newsreader) | `@fontsource-variable/newsreader` | Copyright 2020 The Newsreader Project Authors | SIL Open Font License 1.1 |
| [Tabler Icons](https://github.com/tabler/tabler-icons) | `@tabler/icons-webfont` | Copyright (c) 2020–2026 Paweł Kuna | MIT |

The [AI settings](src/ui/Settings.tsx) use an inline [Anthropic icon from Simple Icons](https://github.com/simple-icons/simple-icons/blob/develop/icons/anthropic.svg). Simple Icons publishes its collection under [CC0 1.0 Universal](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md). See its [guidance on individual icons and brand rights](https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md). Brand names and symbols identify the integrated services. Their use does not imply endorsement.

## Android app

The [Android app](android) includes Newsreader and Space Grotesk as font files. Their SIL Open Font Licenses are in [`android/app/src/main/assets/licenses`](android/app/src/main/assets/licenses) and inside the built app. It also uses AndroidX libraries and Kotlin from Google and JetBrains, under the Apache License 2.0.

## Source, Worker and CLI

The [application manifest](package.json) and [lockfile](package-lock.json) identify the packages installed to build and run Sage. For any package, read its licence and any accompanying notices in its installed directory under `node_modules`. For example, the Tabler package provides its MIT text in `node_modules/@tabler/icons-webfont/LICENSE`.

The `@mattietk/sage` CLI declares [@napi-rs/keyring](https://github.com/Brooooooklyn/keyring-node) as an optional dependency. npm installs this MIT-licensed package and its platform binaries separately for local credential storage.

If you redistribute a prebuilt Worker, a dependency directory or native binaries, review the licences and include the notices from the packages in that distribution. The browser report covers only the web application.

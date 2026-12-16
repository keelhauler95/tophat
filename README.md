# TopHat

TopHat aims to be an elegant system resource monitor for the GNOME shell. It
displays CPU, memory, disk, and network activity, plus detected GPU and NPU
utilization, in the GNOME top bar.

<img src="./screenshots/tophat.png?raw=true" width="1080px" alt="Screenshot of
TopHat">

## Release notes

See [RELEASES.md](RELEASES.md) for the list of fixes and new functionality
included in each release.

## Installation

This fork is hosted at
[github.com/keelhauler95/tophat](https://github.com/keelhauler95/tophat).
It is not listed on GNOME Extensions; build and install it from source using
the instructions below.

### Requirements

- GNOME 45 or newer (older releases of TopHat are available for GNOME 3.32 -
  44 in the legacy branch at https://github.com/fflewddur/tophat/tree/legacy)
- A modestly recent release of the Linux kernel (anything >= 5.0 should work)
- NetworkManager (to monitor network devices)

GPU and NPU metrics depend on the interfaces exposed by the kernel driver.
TopHat reads DRM sysfs and hwmon metrics where available. AMD XDNA NPU
utilization is read from the driver's sensor interface (the same method used
by Resources and Lemonade) through a small Python helper, `npu-sensors.py`,
so `python3` must be installed; if the helper is unavailable, utilization is
estimated from accessible DRM `fdinfo` counters instead. A device can appear
with unavailable metrics when its driver does not expose a supported
interface.

### Compatibility

The latest release of TopHat has been tested on the following systems:

- Arch Linux
- Debian Trixie
- Fedora 42
- Red Hat Enterprise Linux 10
- Ubuntu 24.04 LTS
- Ubuntu 25.04

Even if your system is not in this list, as long as it meets the
requirements mentioned above, you should be able to run TopHat. If not, please
file a bug report on [the issue
tracker](https://github.com/keelhauler95/tophat/issues).

### Manual installation

To install this fork, clone it and build a package. You need Node.js with
Corepack, Yarn, and the GNOME extension build tools.

```sh
git clone https://github.com/keelhauler95/tophat.git
cd tophat
corepack yarn install --immutable
yarn build
./resources/package.sh
```

Install the generated ZIP with GNOME Extensions, then enable it. The current
package is named `tophat@keelhauler95.github.io.v24.shell-extension.zip`:

```sh
gnome-extensions install --force ./tophat@keelhauler95.github.io.v24.shell-extension.zip
gnome-extensions enable tophat@keelhauler95.github.io
```

## Settings

The Network preferences can show upload and download as stacked horizontal bars
or separate side-by-side vertical bars (upload on the left). Both use the
configured maximum speed for their scale.

All of TopHat's settings are displayed in its preferences window, and this is the recommended approach for modifying them. If, however, you need to work with these from the command like, you can use the `gsettings` tools to read and modify them. To view all available settings and their current values, use the command:

```
gsettings --schemadir ~/.local/share/gnome-shell/extensions/tophat@keelhauler95.github.io/schemas list-recursively org.gnome.shell.extensions.tophat
```

Settings can be adjusted with the command:

```
gsettings --schemadir ~/.local/share/gnome-shell/extensions/tophat@keelhauler95.github.io/schemas set org.gnome.shell.extensions.tophat [key] [value]
```

## Contributing

Contributions to improve TopHat are welcome! To avoid duplicate work, check
[the issue tracker](https://github.com/keelhauler95/tophat/issues) first. If an
issue doesn't already exist for your idea, please create one.

TopHat uses Yarn to manage dependencies and define development tasks. Learn
how to install Yarn at https://yarnpkg.com/getting-started/install.

`yarn`: Install project dependencies.  
`yarn build`: Build the project.  
`yarn lint`: Check for common problems.  
`yarn lint:fix`: Fix common problems found by ESLint.  
`yarn format`: Run Prettier to keep the project's coding style consistent.

To keep the code format consistent, please use run `yarn lint && yarn format`
before submitting a PR. If you use VS Code, consider installing the
ESLint and Prettier extensions to automatically run these tools for you.

### Useful development commands

To view logs for GNOME Shell:

    journalctl -f /usr/bin/gnome-shell

To view logs for extension preferences:

    journalctl -f /usr/bin/gjs

To simulate heavy system load, use the `stress-ng` tool, e.g.:

    stress-ng --timeout 10s --cpu 8
    stress-ng --vm-bytes 80% --vm-populate -t 30 -vm 4

To test the development version:

    cd [path to tophat repo]
    yarn build
    mkdir -p ~/.local/share/gnome-shell/extensions/
    ln -s [path to tophat repo]/dist ~/.local/share/gnome-shell/extensions/tophat@keelhauler95.github.io

## License

TopHat is distributed under the terms of the GNU General Public License,
version 3 or later. See the [license] file for details.

### Credits

TopHat was designed and written by [Todd
Kulesza](https://github.com/fflewddur), with much inspiration from the GNOME
[system-monitor
extension](https://extensions.gnome.org/extension/120/system-monitor/) and
[iStat Menus](https://bjango.com/mac/istatmenus/).

### Icons

The images in the 'icons' directory are derived works from
[thenounproject.com](https://thenounproject.com) and used under the [Creative
Commons Attribution license](https://creativecommons.org/licenses/by/3.0/).
The authors of each original work are:

icons/cpu.svg: [jai](https://thenounproject.com/jairam.182/)  
icons/disk.svg: [guntur cahya](https://thenounproject.com/gunturcahya05/)  
icons/logo.svg: [Sergey Krivoy](https://thenounproject.com/krivoydesigner/)  
icons/mem.svg: [Loudoun Design
Co.](https://thenonproject.com/LoudounDesignCo/)  
icons/net.svg: [Pixel Bazaar](https://thenounproject.com/pixelbazaar/)

All icons were edited to make them more legible at small sizes.

The bundled panel icons `processor.svg`, `memory.svg`, `pci.svg`,
`brain-augmented.svg`, `drive-harddisk.svg`, and `arrows-bidirectional.svg` (and their
`tophat-*-symbolic.svg` copies in `icons/symbolic`, used by the preferences
window) are from the
[GNOME symbolic icon catalog](https://icons.design.gnome.org/) and are
licensed under CC0 1.0. Their original creator metadata is retained in each
SVG.

[license]: LICENSE

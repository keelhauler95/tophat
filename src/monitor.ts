// Copyright (C) 2022 Todd Kulesza <todd@dropline.net>

// This file is part of TopHat.

// TopHat is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.

// TopHat is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.

// You should have received a copy of the GNU General Public License
// along with TopHat. If not, see <https://www.gnu.org/licenses/>.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {
  Extension,
  ExtensionMetadata,
  gettext as _,
  ngettext,
} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
const GnomeMajorVer = parseInt(Config.PACKAGE_VERSION.split('.')[0]);

import { MaxHistoryLen, Vitals } from './vitals.js';
import { TopHatMeter } from './meter.js';
import { HistoryChart } from './history.js';

const MENU_COLUMNS = 2;
export const MeterNoVal = 'n/a';
export const NumTopProcs = 6;

export class TopProc {
  public cmd: St.Label;
  public usage: St.Label;
  public in: St.Label;
  public out: St.Label;
  public tooltip: PopupMenu.PopupMenu | null;
  public tooltipLabel;

  constructor() {
    this.cmd = new St.Label({ reactive: true, track_hover: true });
    this.usage = new St.Label();
    this.in = new St.Label();
    this.out = new St.Label();
    this.tooltip = null;
    this.tooltipLabel = new PopupMenu.PopupMenuItem('', {
      style_class: 'tophat-tooltip',
    });
    this.tooltipLabel.label.xExpand = true;
  }

  setCmd(cmd: string) {
    this.cmd.text = cmd;
    this.tooltipLabel.label.text = cmd;
  }

  setTooltip() {
    if (this.tooltip) {
      return;
    }

    this.tooltip = new PopupMenu.PopupMenu(this.cmd, 0.25, St.Side.TOP);
    this.tooltip.addMenuItem(this.tooltipLabel);
    Main.layoutManager.addChrome(this.tooltip.actor);
    this.tooltip.actor.hide();

    this.cmd.connect('event', (actor: Clutter.Actor, event: Clutter.Event) => {
      if (event.type() === Clutter.EventType.ENTER) {
        if (
          this.tooltipLabel.label.text &&
          this.tooltipLabel.label.text.length > 35
        ) {
          this.tooltip?.open(true);
        }
      } else if (event.type() === Clutter.EventType.LEAVE) {
        this.tooltip?.close(true);
      }
    });

    this.cmd.connect('destroy', () => {
      this.tooltip?.destroy();
      this.tooltip = null;
    });
  }
}

export const TopHatMonitor = GObject.registerClass(
  class TopHatMonitor extends PanelMenu.Button {
    private monitorName;
    protected gsettings;
    private box: St.BoxLayout;
    protected icon: St.Icon;
    protected meter: TopHatMeter;
    private menuLayout?: Clutter.GridLayout;
    private menuRow = 0;
    private menuCol = 0;
    protected menuNumCols = 0;
    private menuActionBox: St.BoxLayout;
    protected historyChart: HistoryChart | null;
    protected metadata: ExtensionMetadata;
    protected color: string;
    protected useAccentColor: boolean;
    protected themeContext;
    protected themeContextChanged;
    protected vitals?: Vitals;
    protected vitalsSignals;
    protected settingsSignals;
    private panelStyleChanged;

    constructor(
      nameText: string,
      metadata: ExtensionMetadata,
      gsettings: Gio.Settings
    ) {
      super(0.5, nameText, false);
      this.monitorName = nameText;
      this.metadata = metadata;
      this.gsettings = gsettings;
      this.vitalsSignals = new Array<number>(0);
      this.settingsSignals = new Array<number>(0);
      this.add_style_class_name('tophat-monitor');
      this.connect('style-changed', () => this.queue_relayout());
      const updateLayout = () => {
        this.remove_style_class_name('tophat-layout-normal');
        this.remove_style_class_name('tophat-layout-tight');
        const layout = this.gsettings.get_string('meter-layout');
        if (layout !== 'wide') {
          this.add_style_class_name(`tophat-layout-${layout}`);
        }
      };
      updateLayout();
      this.settingsSignals.push(
        this.gsettings.connect('changed::meter-layout', updateLayout)
      );
      // We need to add the box as a child to `this` before
      // assigning it to this.box
      this.container.remove_all_children();
      const box = new St.BoxLayout();
      this.add_child(box);
      this.box = box;
      this.menuLayout = this.buildMenuBase();
      this.historyChart = null;

      this.icon = new St.Icon({
        style_class: 'system-status-icon tophat-panel-icon',
      });
      this.add_child(this.icon);

      this.meter = new TopHatMeter();
      this.meter.setRoundedBars(this.gsettings.get_boolean('round-meter-bars'));
      [this.color, this.useAccentColor] = this.updateColor();
      this.menuActionBox = new St.BoxLayout({
        style_class: 'tophat-menu-button-box',
        x_align: Clutter.ActorAlign.END,
        y_align: Clutter.ActorAlign.CENTER,
      });

      this.panelStyleChanged = Main.panel.connect('style-changed', (p) => {
        if (p.has_style_class_name('transparent-top-bar')) {
          if (this.meter) {
            this.meter.add_style_class_name('transparent-meter');
          }
        } else {
          if (this.meter) {
            this.meter.remove_style_class_name('transparent-meter');
          }
        }
      });

      this.gsettings.bind(
        'show-icons',
        this.icon,
        'visible',
        Gio.SettingsBindFlags.GET
      );
      this.gsettings.bind(
        'show-menu-actions',
        this.menuActionBox,
        'visible',
        Gio.SettingsBindFlags.GET
      );
      let id = this.gsettings.connect('changed::meter-fg-color', () => {
        [this.color, this.useAccentColor] = this.updateColor();
      });
      this.settingsSignals.push(id);
      id = this.gsettings.connect('changed::round-meter-bars', () => {
        this.meter.setRoundedBars(
          this.gsettings.get_boolean('round-meter-bars')
        );
      });
      this.settingsSignals.push(id);
      id = this.gsettings.connect('changed::use-system-accent', () => {
        [this.color, this.useAccentColor] = this.updateColor();
      });
      this.settingsSignals.push(id);

      // Listen for accent color changes
      this.themeContext = St.ThemeContext.get_for_stage(global.get_stage());
      this.themeContextChanged = this.themeContext.connect('changed', () => {
        [this.color, this.useAccentColor] = this.updateColor();
      });

      this.meter.connect('notify::orientation', () => {
        this.meter.reorient();
      });
    }

    protected setPanelIcon(iconName: string) {
      const path = `${this.metadata.dir.get_path()}/icons/hicolor/scalable/actions/${iconName}.svg`;
      this.icon.gicon = Gio.FileIcon.new(Gio.File.new_for_path(path));
    }

    public override add_child(w: St.Widget) {
      if (this.box) {
        this.box.add_child(w);
      } else {
        super.add_child(w);
      }
    }

    private buildMenuBase() {
      if (!this.menu || !(this.menu instanceof PopupMenu.PopupMenu)) {
        return undefined;
      }

      const statusMenu = new PopupMenu.PopupMenuSection();
      const grid = new St.Widget({
        style_class: 'tophat-menu-grid',
        layout_manager: new Clutter.GridLayout({
          orientation: Clutter.Orientation.VERTICAL,
        }),
      });
      this.menuRow = 0;
      this.menuCol = 0;
      this.menuNumCols = MENU_COLUMNS;
      statusMenu.box.add_child(grid);
      this.menu.addMenuItem(statusMenu);
      return grid.layout_manager as Clutter.GridLayout;
    }

    protected addMenuButtons() {
      if (!this.menu || !(this.menu instanceof PopupMenu.PopupMenu)) {
        return;
      }

      // System resource monitor
      const appButton = new St.Button({
        style_class: 'tophat-menu-action',
        can_focus: true,
        track_hover: true,
      });
      const updateAppIcon = () => {
        const resources =
          this.gsettings.get_string('monitor-app') === 'resources';
        appButton.accessible_name = resources
          ? _('Open Resources')
          : _('Open System Monitor');
        appButton.child = new St.Icon({
          icon_name: resources
            ? 'net.nokyan.Resources-symbolic'
            : 'org.gnome.SystemMonitor-symbolic',
          fallback_icon_name: 'utilities-system-monitor-symbolic',
        });
      };
      updateAppIcon();
      const appSettingId = this.gsettings.connect(
        'changed::monitor-app',
        updateAppIcon
      );
      this.settingsSignals.push(appSettingId);
      appButton.connect('clicked', () => {
        this.menu.close(true);
        const appName = this.gsettings.get_string('monitor-app');
        const app = this.lookupMonitorApp(appName);
        if (!app) {
          Main.notifyError(
            _('Unable to open the selected monitor application'),
            appName === 'resources'
              ? _('Resources is not installed.')
              : _('GNOME System Monitor is not installed.')
          );
          return;
        }
        app.activate();
      });
      this.addActionTooltip(appButton);
      this.menuActionBox.add_child(appButton);

      // TopHat preferences
      const button = new St.Button({
        style_class: 'tophat-menu-action',
        accessible_name: _('Open TopHat preferences'),
        can_focus: true,
        track_hover: true,
      });
      button.child = new St.Icon({
        icon_name: 'preferences-system-symbolic',
      });
      button.connect('clicked', () => {
        this.menu.close(true);
        const extension = Extension.lookupByUUID(this.metadata.uuid);
        if (!extension) {
          console.error(
            `[TopHat] Could not find running extension with UUID ${this.metadata.uuid}`
          );
          return;
        }
        extension.openPreferences();
      });
      this.addActionTooltip(button);
      this.menuActionBox.add_child(button);
      this.menuActionBox.visible =
        this.gsettings.get_boolean('show-menu-actions');
      this.menu.connectObject(
        'open-state-changed',
        (_: PopupMenu.PopupMenuBase, open: boolean) => {
          this.vitals?.detailsNeededInUI(open);
        }
      );
    }

    private addActionTooltip(button: St.Button) {
      const tooltip = new PopupMenu.PopupMenu(button, 0.5, St.Side.TOP);
      const label = new PopupMenu.PopupMenuItem('', {
        style_class: 'tophat-tooltip',
        reactive: false,
        can_focus: false,
      });
      tooltip.addMenuItem(label);
      Main.layoutManager.addChrome(tooltip.actor);
      tooltip.actor.hide();
      button.connect('notify::hover', () => {
        if (button.hover && button.mapped) {
          label.label.text = button.accessible_name ?? '';
          tooltip.open(true);
        } else {
          tooltip.close(true);
        }
      });
      button.connect('notify::mapped', () => {
        if (!button.mapped) {
          tooltip.close(true);
        }
      });
      button.connect('destroy', () => tooltip.destroy());
    }

    protected addMenuHeader(label: St.Label) {
      const header = new St.BoxLayout({
        style_class: 'tophat-menu-title-row',
        x_expand: true,
      });
      label.add_style_class_name('tophat-menu-title');
      label.x_expand = true;
      label.y_align = Clutter.ActorAlign.CENTER;
      label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
      header.add_child(label);
      header.add_child(this.menuActionBox);
      this.addMenuRow(header, 0, this.menuNumCols, 1);
    }

    private lookupMonitorApp(appName: string): Shell.App | null {
      const appSystem = Shell.AppSystem.get_default();
      if (appName === 'resources') {
        return (
          appSystem.lookup_app('net.nokyan.Resources.desktop') ??
          appSystem.lookup_app('net.nokyan.Resources')
        );
      }
      return (
        appSystem.lookup_app('org.gnome.SystemMonitor.desktop') ??
        appSystem.lookup_app('gnome-system-monitor.desktop')
      );
    }

    protected addMenuRow(
      widget: St.Widget,
      col: number,
      colSpan: number,
      rowSpan: number
    ) {
      this.menuLayout?.attach(widget, col, this.menuRow, colSpan, rowSpan);
      this.menuCol += colSpan;
      if (this.menuCol >= this.menuNumCols) {
        this.menuRow++;
        this.menuCol = 0;
      }
    }

    // How long fills take to glide from one reading to the next. Matching
    // the refresh interval keeps them in constant, smooth motion.
    protected updateIntervalMs = 2500;

    public bindVitals(vitals: Vitals) {
      this.vitals = vitals;
      const updateInterval = () => {
        this.updateIntervalMs = vitals.summary_interval * 1000;
        this.meter.setUpdateInterval(this.updateIntervalMs);
        this.historyChart?.setUpdateInterval(this.updateIntervalMs);
      };
      if (vitals.summary_interval > 0) {
        updateInterval();
      }
      const id = vitals.connect('notify::summary-interval', () => {
        updateInterval();
        const then = this.formatChartLimit(vitals.summary_interval);
        this.historyChart?.setThen(then);
      });
      this.vitalsSignals.push(id);
    }

    protected bindHistoryAreaSettings(
      areaSetting: string,
      softFillSetting: string
    ) {
      this.historyChart?.setAreaMode(this.gsettings.get_boolean(areaSetting));
      this.historyChart?.setAreaSoftFill(
        this.gsettings.get_boolean(softFillSetting)
      );
      const areaId = this.gsettings.connect(
        `changed::${areaSetting}`,
        (settings) => {
          this.historyChart?.setAreaMode(settings.get_boolean(areaSetting));
        }
      );
      this.settingsSignals.push(areaId);
      const softFillId = this.gsettings.connect(
        `changed::${softFillSetting}`,
        (settings) => {
          this.historyChart?.setAreaSoftFill(
            settings.get_boolean(softFillSetting)
          );
        }
      );
      this.settingsSignals.push(softFillId);
    }

    protected formatChartLimit(summaryInterval: number) {
      const limitInMins = parseInt(
        ((MaxHistoryLen * summaryInterval) / 60).toFixed(0)
      );
      const label = ngettext('%d min ago', '%d mins ago', limitInMins).format(
        limitInMins
      );
      return label;
    }

    protected updateColor(): [string, boolean] {
      let fgColor = this.gsettings.get_string('meter-fg-color');
      const useAccentColor = this.gsettings.get_boolean('use-system-accent');
      if (useAccentColor && GnomeMajorVer >= 47) {
        const themeContext = St.ThemeContext.get_for_stage(global.get_stage());
        const [color, colorAlt] = themeContext.get_accent_color();
        if (color && colorAlt) {
          fgColor = `rgb(${color.red},${color.green},${color.blue})`;
        }
      }
      this.meter?.setColor(fgColor);
      this.historyChart?.setColor(fgColor);
      return [fgColor, useAccentColor];
    }

    public getMonitorName() {
      return this.monitorName;
    }

    public override destroy() {
      // console.log('Monitor.destroy()');
      for (const id of this.vitalsSignals) {
        this.vitals?.disconnect(id);
      }
      this.vitalsSignals.length = 0;
      for (const id of this.settingsSignals) {
        this.gsettings.disconnect(id);
      }
      if (this.panelStyleChanged > 0) {
        Main.panel.disconnect(this.panelStyleChanged);
        this.panelStyleChanged = 0;
      }
      this.meter.destroy();
      this.box.destroy();
      this.themeContext.disconnect(this.themeContextChanged);
      this.themeContextChanged = 0;
      this.historyChart?.destroy();
      this.historyChart = null;
      super.destroy();
    }
  }
);

export type TopHatMonitor = InstanceType<typeof TopHatMonitor>;

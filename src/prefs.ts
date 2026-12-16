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

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import NM from 'gi://NM';

import {
  ExtensionPreferences,
  gettext as _,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
// @ts-expect-error "Module exists"
import * as Config from 'resource:///org/gnome/Shell/Extensions/js/misc/config.js';

import { normalizeMonitorOrder, readFileSystems } from './helpers.js';

const GnomeMajorVer = parseInt(Config.PACKAGE_VERSION.split('.')[0]);

export default class TopHatPrefs extends ExtensionPreferences {
  fillPreferencesWindow(window: Adw.PreferencesWindow) {
    return new Promise<void>((resolve) => {
      this.loadIconTheme();

      window.add(this.buildGeneralPage());
      window.add(this.buildCpuPage());
      window.add(this.buildGpuPage());
      window.add(this.buildNpuPage());
      window.add(this.buildMemPage());
      window.add(this.buildDiskPage());
      window.add(this.buildNetPage());
      window.set_default_size(750, 475);
      resolve();
    });
  }

  private loadIconTheme() {
    const display = Gdk.Display.get_default();
    if (!display) {
      console.error('[TopHat] Could not connect to default Gdk.Display');
      return;
    }
    const iconTheme = Gtk.IconTheme.get_for_display(display);
    const path = `${this.metadata.dir.get_path()}/icons`;
    if (!iconTheme.get_search_path()?.includes(path)) {
      iconTheme.add_search_path(path);
    }
  }

  private buildGeneralPage() {
    const page = new Adw.PreferencesPage({
      title: _('General'),
      iconName: 'preferences-system-symbolic',
    });

    let group = new Adw.PreferencesGroup({ title: _('Panel') });
    page.add(group);

    // Position in panel
    let choices = new Gtk.StringList();
    choices.append(_('Left edge'));
    choices.append(_('Left'));
    choices.append(_('Center'));
    choices.append(_('Right'));
    choices.append(_('Right edge'));
    this.addComboRow(
      _('Position in panel'),
      choices,
      'position-in-panel',
      group
    );

    choices = new Gtk.StringList();
    choices.append(_('Wide'));
    choices.append(_('Normal'));
    choices.append(_('Tight'));
    this.addComboRow(_('Meter layout'), choices, 'meter-layout', group);

    // Refresh speed
    choices = new Gtk.StringList();
    choices.append(_('Slow'));
    choices.append(_('Medium'));
    choices.append(_('Fast'));
    choices.append(_('Faster'));
    choices.append(_('Fastest'));
    this.addComboRow(_('Refresh speed'), choices, 'refresh-rate', group);

    page.add(this.buildMonitorOrderGroup());

    group = new Adw.PreferencesGroup({ title: _('Appearance') });
    page.add(group);

    // Meter color
    let control: Gtk.Switch | null;
    control = null;

    if (GnomeMajorVer >= 47) {
      const accentRow = this.addActionRow(
        _('Use system accent color'),
        'use-system-accent',
        group
      );
      control = accentRow.get_activatable_widget() as Gtk.Switch;
    }
    this.addColorRow(_('Meter color'), 'meter-fg-color', group, control);
    this.addActionRow(_('Round meter bars'), 'round-meter-bars', group);

    // Show icons
    this.addActionRow(_('Show icons beside monitors'), 'show-icons', group);

    group = new Adw.PreferencesGroup({ title: _('Menus') });
    page.add(group);

    this.addActionRow(
      _('Show action buttons in menus'),
      'show-menu-actions',
      group
    );

    choices = new Gtk.StringList();
    choices.append(_('System Monitor'));
    choices.append(_('Resources'));
    const appRow = this.addComboRow(
      _('Application opened by monitor buttons'),
      choices,
      'monitor-app',
      group
    );
    this.setRowVisibleWhenAll(appRow, ['show-menu-actions']);

    this.addActionRow(
      _('Group top processes by command'),
      'group-procs',
      group
    );

    return page;
  }

  private buildMonitorOrderGroup() {
    const settings = this.getSettings();
    const group = new Adw.PreferencesGroup({
      title: _('Monitor order'),
      description: _('Order of the monitors in the panel'),
    });
    const names: Record<string, string> = {
      cpu: _('CPU'),
      mem: _('Memory'),
      disk: _('Disk'),
      net: _('Network'),
      gpu: _('GPU'),
      npu: _('NPU'),
    };
    const icons: Record<string, string> = {
      cpu: 'tophat-processor-symbolic',
      mem: 'tophat-memory-symbolic',
      disk: 'tophat-drive-harddisk-symbolic',
      net: 'tophat-arrows-bidirectional-symbolic',
      gpu: 'tophat-pci-symbolic',
      npu: 'tophat-brain-augmented-symbolic',
    };
    let rows = new Array<Adw.ActionRow>();
    let draggedKey: string | null = null;
    let pendingOrder: string[] | null = null;
    let focusKey: string | null = null;
    let indicator: Adw.ActionRow | null = null;
    const dropStyle = new Gtk.CssProvider();
    dropStyle.load_from_data(
      '.tophat-order-row:drop(active) { box-shadow: none; border-color: transparent; }' +
        '.tophat-order-row.tophat-drop-before { box-shadow: inset 0 2px @accent_color; }' +
        '.tophat-order-row.tophat-drop-after { box-shadow: inset 0 -2px @accent_color; }' +
        '.tophat-dragging { opacity: 0.4; }' +
        '.tophat-drag-preview { padding: 10px 14px; border-radius: 8px; ' +
        'background-color: @window_bg_color; box-shadow: 0 4px 12px rgba(0,0,0,0.25); }',
      -1
    );

    const move = (key: string, target: string, after: boolean) => {
      const order = normalizeMonitorOrder(settings.get_strv('monitor-order'));
      const from = order.indexOf(key);
      if (from < 0 || !order.includes(target) || key === target) {
        return null;
      }
      order.splice(from, 1);
      const position = order.indexOf(target) + (after ? 1 : 0);
      if (position === from) {
        return null;
      }
      order.splice(position, 0, key);
      return order;
    };

    const clearDropIndicator = () => {
      indicator?.remove_css_class('tophat-drop-before');
      indicator?.remove_css_class('tophat-drop-after');
      indicator = null;
    };

    const render = () => {
      clearDropIndicator();
      for (const row of rows) {
        group.remove(row);
      }
      rows = [];
      const order = normalizeMonitorOrder(settings.get_strv('monitor-order'));
      order.forEach((key, i) => {
        const row = new Adw.ActionRow({
          title: names[key],
          cssClasses: ['tophat-order-row'],
        });
        row
          .get_style_context()
          .add_provider(dropStyle, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        const handle = new Gtk.Image({
          iconName: 'list-drag-handle-symbolic',
          valign: Gtk.Align.CENTER,
          tooltipText: _('Drag to reorder'),
        });
        row.add_prefix(
          new Gtk.Image({ iconName: icons[key], valign: Gtk.Align.CENTER })
        );
        row.add_suffix(handle);

        const source = new Gtk.DragSource({ actions: Gdk.DragAction.MOVE });
        source.connect('prepare', () => Gdk.ContentProvider.new_for_value(key));
        source.connect('drag-begin', (_source, drag) => {
          draggedKey = key;
          pendingOrder = null;
          row.add_css_class('tophat-dragging');
          if (drag) {
            const preview = new Gtk.Box({
              spacing: 12,
              cssClasses: ['tophat-drag-preview'],
            });
            preview
              .get_style_context()
              .add_provider(dropStyle, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
            preview.append(new Gtk.Image({ iconName: icons[key] }));
            preview.append(new Gtk.Label({ label: names[key] }));
            Gtk.DragIcon.get_for_drag(drag).set_child(preview);
          }
        });
        source.connect('drag-end', () => {
          draggedKey = null;
          clearDropIndicator();
          row.remove_css_class('tophat-dragging');
          const next = pendingOrder;
          pendingOrder = null;
          if (next) {
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
              settings.set_strv('monitor-order', next);
              return GLib.SOURCE_REMOVE;
            });
          }
        });
        row.add_controller(source);

        const target = Gtk.DropTarget.new(
          GObject.TYPE_STRING,
          Gdk.DragAction.MOVE
        );
        target.connect('motion', (_target, _x, y) => {
          clearDropIndicator();
          const after = y >= row.get_height() / 2;
          if (!draggedKey || !move(draggedKey, key, after)) {
            return 0;
          }
          indicator = after ? (rows[i + 1] ?? row) : row;
          indicator.add_css_class(
            after && i === rows.length - 1
              ? 'tophat-drop-after'
              : 'tophat-drop-before'
          );
          return Gdk.DragAction.MOVE;
        });
        target.connect('leave', clearDropIndicator);
        target.connect('drop', (_target, value, _x, y) => {
          clearDropIndicator();
          if (typeof value !== 'string' || value !== draggedKey) {
            return false;
          }
          pendingOrder = move(value, key, y >= row.get_height() / 2);
          return pendingOrder !== null;
        });
        row.add_controller(target);

        const actions = new Gio.SimpleActionGroup();
        const menu = new Gio.Menu();
        for (const [actionName, label, offset] of [
          ['up', _('Move up'), -1],
          ['down', _('Move down'), 1],
        ] as const) {
          const action = new Gio.SimpleAction({ name: actionName });
          action.enabled = i + offset >= 0 && i + offset < order.length;
          action.connect('activate', () => {
            const next = move(key, order[i + offset], offset > 0);
            if (next) {
              focusKey = key;
              settings.set_strv('monitor-order', next);
            }
          });
          actions.add_action(action);
          menu.append(label, `order.${actionName}`);
        }
        row.insert_action_group('order', actions);
        const menuButton = new Gtk.MenuButton({
          iconName: 'view-more-symbolic',
          tooltipText: _('Reorder monitor'),
          valign: Gtk.Align.CENTER,
          menuModel: menu,
        });
        row.add_suffix(menuButton);
        group.add(row);
        rows.push(row);
        if (key === focusKey) {
          GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            menuButton.grab_focus();
            return GLib.SOURCE_REMOVE;
          });
        }
      });
      focusKey = null;
    };

    settings.connect('changed::monitor-order', render);
    render();
    return group;
  }

  private buildCpuPage() {
    const page = new Adw.PreferencesPage({
      title: _('CPU'),
      iconName: 'tophat-processor-symbolic',
    });

    const group = new Adw.PreferencesGroup({ title: _('CPU') });
    page.add(group);

    // Enable
    this.addActionRow(_('Show the CPU monitor'), 'show-cpu', group);

    // Visualization
    const choices = new Gtk.StringList();
    choices.append(_('Usage meter'));
    choices.append(_('Numeric value'));
    choices.append(_('Both meter and value'));
    const displayRow = this.addComboRow(
      _('Show as'),
      choices,
      'cpu-display',
      group
    );
    this.setRowVisibleWhenAll(displayRow, ['show-cpu']);
    const showValueRow = this.addActionRow(
      _('Show usage value in panel'),
      'cpu-show-value',
      group
    );
    this.setRowVisibleWhen(showValueRow, ['show-cpu', 'cpu-display'], () => {
      const settings = this.getSettings();
      return (
        settings.get_boolean('show-cpu') &&
        settings.get_enum('cpu-display') !== 0
      );
    });

    const meterVisible = () =>
      this.getSettings().get_boolean('show-cpu') &&
      this.getSettings().get_enum('cpu-display') !== 1;

    const showCoresRow = this.addActionRow(
      _('Show each core'),
      'cpu-show-cores',
      group
    );
    this.setRowVisibleWhen(
      showCoresRow,
      ['show-cpu', 'cpu-display'],
      meterVisible
    );

    const sortCoresRow = this.addActionRow(
      _('Sort cores by usage'),
      'cpu-sort-cores',
      group
    );
    this.setRowVisibleWhen(
      sortCoresRow,
      ['show-cpu', 'cpu-display', 'cpu-show-cores'],
      () => meterVisible() && this.getSettings().get_boolean('cpu-show-cores')
    );

    // Line chart instead of bars
    const lineChartRow = this.addActionRow(
      _('Show meter as a line chart'),
      'cpu-line-chart',
      group
    );
    this.setRowVisibleWhen(
      lineChartRow,
      ['show-cpu', 'cpu-display', 'cpu-show-cores'],
      () => meterVisible() && this.getSettings().get_boolean('cpu-show-cores')
    );

    const separatorsRow = this.addActionRow(
      _('Show separators between cores'),
      'cpu-line-separators',
      group
    );
    this.setRowVisibleWhen(
      separatorsRow,
      ['show-cpu', 'cpu-display', 'cpu-show-cores', 'cpu-line-chart'],
      () =>
        meterVisible() &&
        this.getSettings().get_boolean('cpu-show-cores') &&
        this.getSettings().get_boolean('cpu-line-chart')
    );
    const lineSoftFillRow = this.addActionRow(
      _('Use a softer area fill'),
      'cpu-line-soft-fill',
      group
    );
    this.setRowVisibleWhen(
      lineSoftFillRow,
      ['show-cpu', 'cpu-display', 'cpu-show-cores', 'cpu-line-chart'],
      () =>
        meterVisible() &&
        this.getSettings().get_boolean('cpu-show-cores') &&
        this.getSettings().get_boolean('cpu-line-chart')
    );

    this.addHistoryGroup(page, 'cpu', ['show-cpu']);

    // Normalize process CPU usage
    this.addConditionalActionRow(
      _('Normalize per-process CPU usage by CPU cores'),
      'cpu-normalize-proc-use',
      ['show-cpu', 'cpu-show-cores'],
      group
    );

    return page;
  }

  private buildGpuPage() {
    const page = new Adw.PreferencesPage({
      title: _('GPU'),
      iconName: 'tophat-pci-symbolic',
    });
    const group = new Adw.PreferencesGroup({ title: _('GPU') });
    page.add(group);

    this.addActionRow(_('Show GPU monitors'), 'show-gpu', group);
    this.addConditionalActionRow(
      _('Show usage value in panel'),
      'gpu-show-value',
      ['show-gpu'],
      group
    );
    this.addHistoryGroup(page, 'gpu', ['show-gpu']);
    return page;
  }

  private buildNpuPage() {
    const page = new Adw.PreferencesPage({
      title: _('NPU'),
      iconName: 'tophat-brain-augmented-symbolic',
    });
    const group = new Adw.PreferencesGroup({ title: _('NPU') });
    page.add(group);

    this.addActionRow(_('Show NPU monitors'), 'show-npu', group);

    this.addConditionalActionRow(
      _('Show usage value in panel'),
      'npu-show-value',
      ['show-npu'],
      group
    );
    this.addHistoryGroup(page, 'npu', ['show-npu']);
    return page;
  }

  private buildMemPage() {
    const page = new Adw.PreferencesPage({
      title: _('Memory'),
      iconName: 'tophat-memory-symbolic',
    });

    const group = new Adw.PreferencesGroup({ title: _('Memory') });
    page.add(group);

    // Enable
    this.addActionRow(_('Show the memory monitor'), 'show-mem', group);

    // Visualization
    const choices = new Gtk.StringList();
    choices.append(_('Usage meter'));
    choices.append(_('Numeric value'));
    choices.append(_('Both meter and value'));
    const displayRow = this.addComboRow(
      _('Show as'),
      choices,
      'mem-display',
      group
    );
    this.setRowVisibleWhenAll(displayRow, ['show-mem']);
    const showValueRow = this.addActionRow(
      _('Show usage value in panel'),
      'mem-show-value',
      group
    );
    this.setRowVisibleWhen(showValueRow, ['show-mem', 'mem-display'], () => {
      const settings = this.getSettings();
      return (
        settings.get_boolean('show-mem') &&
        settings.get_enum('mem-display') !== 0
      );
    });

    // Absolute units
    const absUnitsRow = this.addActionRow(
      _('Show usage in GB'),
      'mem-abs-units',
      group
    );
    this.setRowVisibleWhen(
      absUnitsRow,
      ['show-mem', 'mem-display', 'mem-show-value'],
      () => {
        const settings = this.getSettings();
        return (
          settings.get_boolean('show-mem') &&
          settings.get_enum('mem-display') !== 0 &&
          settings.get_boolean('mem-show-value')
        );
      }
    );

    this.addHistoryGroup(page, 'mem', ['show-mem']);

    return page;
  }

  private buildDiskPage() {
    const page = new Adw.PreferencesPage({
      title: _('Disk'),
      iconName: 'tophat-drive-harddisk-symbolic',
    });

    let group = new Adw.PreferencesGroup({ title: _('Disk activity') });
    page.add(group);

    // Enable
    this.addActionRow(_('Show the disk activity monitor'), 'show-disk', group);
    this.addConditionalActionRow(
      _('Show read/write speeds in panel'),
      'disk-show-values',
      ['show-disk'],
      group
    );
    this.addHistoryGroup(
      page,
      'disk',
      ['show-disk', 'show-fs'],
      true,
      _('Disk activity history')
    );

    group = new Adw.PreferencesGroup({ title: _('Filesystem usage') });
    page.add(group);

    // Enable
    this.addActionRow(_('Show the filesystem monitor'), 'show-fs', group);

    // Visualization
    const choices = new Gtk.StringList();
    choices.append(_('Usage meter'));
    choices.append(_('Numeric value'));
    choices.append(_('Both meter and value'));
    const displayRow = this.addComboRow(
      _('Show as'),
      choices,
      'fs-display',
      group
    );
    this.setRowVisibleWhenAll(displayRow, ['show-fs']);
    const showValueRow = this.addActionRow(
      _('Show usage value in panel'),
      'fs-show-value',
      group
    );
    this.setRowVisibleWhen(showValueRow, ['show-fs', 'fs-display'], () => {
      const settings = this.getSettings();
      return (
        settings.get_boolean('show-fs') && settings.get_enum('fs-display') !== 0
      );
    });

    // Filesystem mount to monitor in the topbar
    const fsMountChoices = new Gtk.StringList();
    const monitorMountRow = this.addComboRow(
      _('Filesystem to monitor in topbar'),
      fsMountChoices,
      'mount-to-monitor',
      group,
      false
    );
    this.setRowVisibleWhenAll(monitorMountRow, ['show-fs']);

    // Filesystem mounts to monitor in the menu
    const row = new Adw.ExpanderRow({
      title: _('Filesystems to show in menu'),
    });
    group.add(row);
    this.setRowVisibleWhen(row, ['show-fs', 'show-disk'], () => {
      const settings = this.getSettings();
      return (
        settings.get_boolean('show-fs') || settings.get_boolean('show-disk')
      );
    });
    // Find available filesystems and add them to our widgets
    readFileSystems()
      .then((filesystems) => {
        const settings = this.getSettings();
        const toHide = settings
          .get_string('fs-hide-in-menu')
          .split(';')
          .filter((s) => {
            return s.length > 0;
          });
        const mountToMonitor = settings.get_string('mount-to-monitor');
        fsMountChoices.append(_('Automatic'));
        let i = 1;
        for (const fs of filesystems) {
          fsMountChoices.append(fs.mount);
          if (mountToMonitor === fs.mount) {
            monitorMountRow.set_selected(i);
          }
          const fsRow = new Adw.ActionRow({ title: fs.mount });
          const toggle = new Gtk.Switch({
            active: !toHide.includes(fs.mount),
            valign: Gtk.Align.CENTER,
          });
          //@ts-expect-error does not exist
          toggle.fs = fs.mount;
          toggle.connect('notify::active', (w) => {
            const toHide = settings
              .get_string('fs-hide-in-menu')
              .split(';')
              .filter((s) => {
                return s.length > 0;
              });
            if (w.get_active() && toHide.includes(w.fs)) {
              const i = toHide.indexOf(w.fs);
              if (i > -1) {
                toHide.splice(i, 1);
              }
            } else if (!w.get_active() && !toHide.includes(w.fs)) {
              toHide.push(w.fs);
            }
            settings.set_string(
              'fs-hide-in-menu',
              toHide
                .filter((s) => {
                  return s.length > 0;
                })
                .join(';')
            );
          });
          fsRow.add_suffix(toggle);
          row.add_row(fsRow);
          i++;
        }
      })
      .catch((err) => {
        console.error(
          `[TopHat] Error building filesystem preference page: ${err}`
        );
      });

    return page;
  }

  private buildNetPage() {
    const page = new Adw.PreferencesPage({
      title: _('Network'),
      iconName: 'tophat-arrows-bidirectional-symbolic',
    });

    const group = new Adw.PreferencesGroup({ title: _('Network') });
    page.add(group);

    // Enable network monitor
    this.addActionRow(_('Show the network monitor'), 'show-net', group);

    this.addConditionalActionRow(
      _('Show upload and download as bars'),
      'net-show-bars',
      ['show-net'],
      group
    );
    this.addConditionalActionRow(
      _('Use vertical bars (upload left, download right)'),
      'net-vertical-bars',
      ['show-net', 'net-show-bars'],
      group
    );
    this.addConditionalActionRow(
      _('Show upload/download speeds in panel'),
      'net-show-values',
      ['show-net'],
      group
    );

    const settings = this.getSettings();
    const maxSpeedRow = new Adw.SpinRow({
      title: _('Maximum speed (Mbps)'),
      adjustment: new Gtk.Adjustment({
        lower: 1,
        upper: 1_000_000,
        step_increment: 1,
        page_increment: 100,
        page_size: 0,
        value: settings.get_double('net-max-speed'),
      }),
      digits: 0,
      numeric: true,
      snap_to_ticks: true,
    });
    settings.bind(
      'net-max-speed',
      maxSpeedRow,
      'value',
      Gio.SettingsBindFlags.DEFAULT
    );
    group.add(maxSpeedRow);
    this.setRowVisibleWhenAll(maxSpeedRow, ['show-net', 'net-show-bars']);

    this.addHistoryGroup(page, 'net', ['show-net'], true);

    // Select network device
    const netDevChoices = new Gtk.StringList();
    netDevChoices.append(_('Automatic'));
    NM.Client.new_async(null, (obj, result) => {
      if (!obj) {
        console.error('[TopHat] obj is null');
        return;
      }
      const client = NM.Client.new_finish(result);
      if (!client) {
        console.error('[TopHat] client is null');
        return;
      }
      const devices = client.get_devices();
      for (const d of devices) {
        const iface = d.get_iface();
        const dt = d.get_device_type();
        if (dt !== NM.DeviceType.LOOPBACK) {
          netDevChoices.append(iface);
        }
      }
      const deviceRow = this.addComboRow(
        _('Network device'),
        netDevChoices,
        'network-device',
        group,
        false
      );
      this.setRowVisibleWhenAll(deviceRow, ['show-net']);
    });

    // Bits or bytes?
    const choices = new Gtk.StringList();
    choices.append(_('Bytes'));
    choices.append(_('Bits'));
    const unitRow = this.addComboRow(
      _('Measurement unit'),
      choices,
      'network-usage-unit',
      group
    );
    this.setRowVisibleWhenAll(unitRow, ['show-net']);

    return page;
  }

  private addHistoryGroup(
    page: Adw.PreferencesPage,
    monitor: string,
    enabledSettings: string[],
    multipleCharts = false,
    title = _('History')
  ) {
    const group = new Adw.PreferencesGroup({ title });
    page.add(group);
    this.setRowVisibleWhen(group, enabledSettings, () => {
      const settings = this.getSettings();
      return enabledSettings.some((name) => settings.get_boolean(name));
    });
    this.addActionRow(
      multipleCharts
        ? _('Show history as area charts')
        : _('Show history as an area chart'),
      `${monitor}-history-area`,
      group
    );
    this.addConditionalActionRow(
      _('Use a softer area fill'),
      `${monitor}-history-soft-fill`,
      [`${monitor}-history-area`],
      group
    );
  }

  private addActionRow(
    label: string,
    setting: string,
    group: Adw.PreferencesGroup
  ) {
    const settings = this.getSettings();
    const row = new Adw.ActionRow({ title: label });
    group.add(row);

    const toggle = new Gtk.Switch({
      active: settings.get_boolean(setting),
      valign: Gtk.Align.CENTER,
    });
    settings.bind(setting, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(toggle);
    row.activatable_widget = toggle;
    return row;
  }

  private addConditionalActionRow(
    label: string,
    setting: string,
    parentSettings: string | string[],
    group: Adw.PreferencesGroup
  ) {
    const row = this.addActionRow(label, setting, group);
    this.setRowVisibleWhenAll(
      row,
      Array.isArray(parentSettings) ? parentSettings : [parentSettings]
    );
    return row;
  }

  private setRowVisibleWhenAll(row: Gtk.Widget, settingsNames: string[]) {
    this.setRowVisibleWhen(row, settingsNames, () => {
      const settings = this.getSettings();
      return settingsNames.every((name) => settings.get_boolean(name));
    });
  }

  private setRowVisibleWhen(
    row: Gtk.Widget,
    settingsNames: string[],
    predicate: () => boolean
  ) {
    const settings = this.getSettings();
    const updateVisibility = () => {
      row.visible = predicate();
    };
    updateVisibility();
    for (const name of settingsNames) {
      settings.connect(`changed::${name}`, updateVisibility);
    }
  }

  private addColorRow(
    label: string,
    setting: string,
    group: Adw.PreferencesGroup,
    control: Gtk.Switch | null
  ) {
    const settings = this.getSettings();
    const row = new Adw.ActionRow({ title: label });
    group.add(row);

    const button = new Gtk.ColorButton();
    const color = settings.get_string(setting);
    if (color) {
      const rgba = new Gdk.RGBA();
      rgba.parse(color);
      button.set_rgba(rgba);
    }
    button.connect('color-set', (w) => {
      settings.set_string('meter-fg-color', w.get_rgba().to_string());
    });

    if (control) {
      row.visible = !control.active;
      control.connect('notify::active', (w: Gtk.Switch) => {
        row.visible = !w.active;
      });
    }

    row.add_suffix(button);
    row.activatable_widget = button;
  }

  private addComboRow(
    label: string,
    choices: Gtk.StringList,
    setting: string,
    group: Adw.PreferencesGroup,
    settingIsEnum = true
  ) {
    const settings = this.getSettings();
    let selected = 0;
    if (settingIsEnum) {
      selected = settings.get_enum(setting);
    } else {
      const selectedVal = settings.get_string(setting);
      for (let i = 0; choices && i < choices.get_n_items(); i++) {
        if (selectedVal === choices.get_string(i)) {
          selected = i;
        }
      }
    }

    const row = new Adw.ComboRow({
      title: label,
      model: choices,
      selected: selected,
    });

    row.connect('notify::selected', (widget: Adw.ComboRow) => {
      if (settingIsEnum) {
        settings.set_enum(setting, widget.selected);
      } else {
        const item = widget.selectedItem as Gtk.StringObject;
        settings.set_string(setting, item.string);
      }
    });

    group.add(row);
    return row;
  }
}

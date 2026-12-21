import React from 'react';
import {
  ActionIcon,
  Button,
  Checkbox,
  Group,
  NativeSelect,
  SegmentedControl,
  Text,
  TextInput,
  Tooltip
} from '@mantine/core';
import { IconClipboard, IconFolder, IconPlayerPlay, IconSquare, IconUpload } from '@tabler/icons-react';
import type { Settings } from '@shared/types';
import styles from './ActionCard.module.css';
import surface from './SurfaceCard.module.css';
import { AdvancedOptionsPanel } from './AdvancedOptionsPanel';

export type Mode = 'single' | 'batch';

export function ActionCard(props: {
  settings: Settings;
  busy: boolean;
  url: string;
  mode: Mode;
  batchFile: { filePath: string; urls: string[] } | null;
  urlError?: string | null;
  destError?: string | null;
  onModeChange: (m: Mode) => void;
  onUrlChange: (v: string) => void;
  onPatchSettings: (patch: Partial<Settings>) => void | Promise<void>;
  onChooseDestination: () => void | Promise<void>;
  onPasteUrl: () => void | Promise<void>;
  onStartSingle: () => void | Promise<void>;
  onChooseTxt: () => void | Promise<void>;
  onStartBatch: () => void | Promise<void>;
  onCancel: () => void | Promise<void>;
}) {
  const s = props.settings;

  const canStartSingle = !props.busy && props.url.trim().length > 0 && !!s.destinationDir;
  const canStartBatch = !props.busy && !!props.batchFile && !!s.destinationDir;

  const single = props.mode === 'single';

  return (
    <div className={surface.card}>
      <div className={styles.grid}>
        <div className={styles.row}>
          <div className={styles.path}>
            <Text size="sm" fw={650}>
              Destination
            </Text>
            <Text size="sm" c={props.destError ? 'red' : 'dimmed'} truncate title={s.destinationDir}>
              {props.destError || s.destinationDir || 'Choose a folder to save downloads'}
            </Text>
          </div>
          <Button size="xs" leftSection={<IconFolder size={16} />} variant="light" onClick={props.onChooseDestination} disabled={props.busy}>
            Choose folder
          </Button>
        </div>

        <div className={styles.row}>
          <Text size="sm" c="dimmed" className={styles.path} truncate title={single ? undefined : props.batchFile?.filePath}>
            {single
              ? 'Paste a video or playlist link.'
              : props.batchFile
                ? `${props.batchFile.urls.length} links from ${props.batchFile.filePath}`
                : 'Choose a TXT file (one URL per line).'}
          </Text>
          <SegmentedControl
            size="xs"
            radius="xl"
            aria-label="Download mode"
            value={props.mode}
            onChange={(v) => props.onModeChange(v as Mode)}
            data={[
              { value: 'single', label: 'Single' },
              { value: 'batch', label: 'Batch' }
            ]}
            styles={{
              root: { background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.09)' },
              indicator: { background: 'rgba(76,125,255,0.18)', border: '1px solid rgba(76,125,255,0.28)' },
              label: { fontWeight: 650 }
            }}
            disabled={props.busy}
          />
        </div>

        {single ? (
          <TextInput
            aria-label="YouTube URL"
            placeholder="https://www.youtube.com/watch?v=..."
            value={props.url}
            onChange={(e) => props.onUrlChange(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canStartSingle) void props.onStartSingle();
            }}
            disabled={props.busy}
            error={props.urlError ?? undefined}
            rightSection={
              <Tooltip label="Paste from clipboard" openDelay={450}>
                <ActionIcon variant="subtle" color="blue" onClick={props.onPasteUrl} disabled={props.busy} aria-label="Paste URL">
                  <IconClipboard size={16} />
                </ActionIcon>
              </Tooltip>
            }
            rightSectionWidth={44}
          />
        ) : null}

        <div className={styles.fields}>
          <NativeSelect
            label="Format"
            value={s.format}
            onChange={(e) => props.onPatchSettings({ format: e.currentTarget.value as Settings['format'] })}
            data={[
              { value: 'mp3', label: 'MP3 (audio)' },
              { value: 'mp4', label: 'MP4 (video)' }
            ]}
            disabled={props.busy}
          />
          {s.format === 'mp3' ? (
            <NativeSelect
              label="MP3 bitrate"
              value={String(s.mp3BitrateKbps)}
              onChange={(e) =>
                props.onPatchSettings({ mp3BitrateKbps: Number(e.currentTarget.value) as Settings['mp3BitrateKbps'] })
              }
              data={[
                { value: '128', label: '128 kbps' },
                { value: '192', label: '192 kbps (default)' },
                { value: '256', label: '256 kbps' },
                { value: '320', label: '320 kbps' }
              ]}
              disabled={props.busy}
            />
          ) : null}
          <div className={styles.check}>
            <Checkbox
              size="sm"
              label="Skip already downloaded"
              checked={s.skipExisting}
              onChange={(e) => props.onPatchSettings({ skipExisting: e.currentTarget.checked })}
              disabled={props.busy}
            />
          </div>
        </div>

        <AdvancedOptionsPanel settings={s} busy={props.busy} onPatch={props.onPatchSettings} />

        <div className={`${styles.row} ${styles.wrap}`}>
          <Group gap={10}>
            <Button
              className={styles.btnPrimary}
              leftSection={<IconPlayerPlay size={16} />}
              onClick={single ? props.onStartSingle : props.onStartBatch}
              disabled={single ? !canStartSingle : !canStartBatch}
            >
              {single ? 'Start' : 'Start batch'}
            </Button>
            <Button leftSection={<IconUpload size={16} />} variant="light" onClick={props.onChooseTxt} disabled={props.busy}>
              Choose TXT
            </Button>
          </Group>
          <Button leftSection={<IconSquare size={16} />} color="red" variant="light" onClick={props.onCancel} disabled={!props.busy}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

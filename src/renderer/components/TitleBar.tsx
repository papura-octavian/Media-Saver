import React from 'react';
import { IconDownload } from '@tabler/icons-react';
import type { JobStatus } from '@shared/types';
import styles from './TitleBar.module.css';

const STATUS: Record<JobStatus, { label: string; className?: string }> = {
  idle: { label: 'IDLE', className: styles.statusIdle },
  running: { label: 'RUNNING', className: styles.statusRunning },
  cancelling: { label: 'CANCELLING', className: styles.statusRunning },
  cancelled: { label: 'CANCELLED', className: styles.statusIdle },
  finished: { label: 'DONE', className: styles.statusDone },
  error: { label: 'ERROR', className: styles.statusError }
};

export function TitleBar(props: { status: JobStatus; batchLabel?: string | null; update?: string | null }) {
  const status = STATUS[props.status];
  return (
    <div className={styles.bar}>
      <div className={styles.left}>
        {/* Same tile as the app icon and the skipit.space listing. */}
        <div className={styles.iconWrap} aria-hidden>
          <IconDownload size={16} stroke={2.2} />
        </div>
        <div className={styles.title}>Media Saver</div>
      </div>

      <div className={styles.right}>
        {props.update ? (
          <button className={styles.update} onClick={() => window.mediaSaver.openReleasesPage()} title="Open the download page">
            Update {props.update}
          </button>
        ) : null}
        <div className={`${styles.statusChip} ${status.className ?? ''}`} title={props.batchLabel ?? undefined}>
          <span className={styles.statusDot} />
          <span className={styles.statusText}>{status.label}</span>
          {props.batchLabel ? <span className={styles.statusSub}>{props.batchLabel}</span> : null}
        </div>
      </div>
    </div>
  );
}

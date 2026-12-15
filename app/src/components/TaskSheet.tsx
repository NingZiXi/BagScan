import type { LanNote, LanPreview, LanTask } from '../lib/lan';
import { useEffect, useState } from 'preact/hooks';
import { CodeEntry } from './CodeEntry';
import { Icon } from './Icon';
import { PhotoLocator } from './PhotoLocator';
import { t } from '../lib/i18n';

export type SheetState = { kind: 'idle' } | { kind: 'decoding' } | { kind: 'ok'; label: string } | { kind: 'fail'; other: boolean; error?: string };

interface Props {
  task: LanTask;
  index: number;
  total: number;
  preview?: LanPreview;
  state: SheetState;
  /** 电脑对这袋最近一次扫码的处理结果 */
  note?: Pick<LanNote, 'text' | 'tone'>;
  hasNext: boolean;
  onShoot: () => void;
  /** 去下一袋（shoot=true 时顺便打开相机） */
  onNext: (shoot: boolean) => void;
  onSendPhoto?: () => void;
  /** 发给电脑失败时重发 */
  onRetry?: () => void;
  /** 二维码读不出：手动输入的 C 编号 */
  onCode?: (code: string) => void;
  /** 这袋没有立创标签（淘宝等） */
  onNoLabel?: () => void;
  onView: () => void;
  onClose: () => void;
}

/** 补标签：一袋一页。上面整张照片标出位置，点“拍照识别”调系统相机，拍完在手机上读二维码 */
export function TaskSheet({ task, index, total, preview, state, note, hasNext, onShoot, onNext, onSendPhoto, onRetry, onCode, onNoLabel, onView, onClose }: Props) {
  const [typing, setTyping] = useState(false);
  // 换到下一袋时收起输入框
  useEffect(() => setTyping(false), [task.id]);
  return (
    <div class="ts">
      <header class="ts-head">
        <div class="ts-t">
          <span>{t('补标签 · 第 {i} / {total} 袋', { i: index + 1, total })}</span>
          <b>{task.title}</b>
        </div>
        <button class="ts-x" aria-label={t('返回清单')} onClick={onClose}>
          <Icon name="x" size={20} />
        </button>
      </header>

      <div class="ts-body">
        <div class="ts-map">
          {preview ? <PhotoLocator preview={preview} box={task.box} onClick={onView} /> : task.thumb && <img class="ts-solo" src={task.thumb} alt="" />}
          {preview && task.thumb && <img class="ts-thumb" src={task.thumb} alt="" onClick={onView} />}
          {preview && (
            <button class="ts-zoom" onClick={onView} aria-label={t('放大看')}>
              <Icon name="search" size={15} />
            </button>
          )}
        </div>

        {typing && onCode ? (
          <CodeEntry
            title={t('输入这袋标签上的 C 编号')}
            onSubmit={(code) => {
              setTyping(false);
              onCode(code);
            }}
            onCancel={() => setTyping(false)}
          />
        ) : (
        <div class={`ts-status is-${state.kind}`}>
          {state.kind === 'idle' && (
            <>
              <Icon name="camera" size={18} />
              <div>
                <span>{t('照着红框找到这袋，对准标签拍一张：二维码占画面一半左右最好，拍清楚就行。')}</span>
                {onCode && (
                  <button class="ts-link" onClick={() => setTyping(true)}>
                    {t('二维码糊了？手动输入 C 编号')}
                  </button>
                )}
                {onNoLabel && (
                  <button class="ts-link is-quiet" onClick={onNoLabel}>
                    {t('这袋没有立创标签（淘宝等）')}
                  </button>
                )}
              </div>
            </>
          )}
          {state.kind === 'decoding' && (
            <>
              <Icon name="refresh" size={18} class="spin" />
              <span>{t('正在识别…')}</span>
            </>
          )}
          {state.kind === 'ok' && (
            <>
              <Icon name="check" size={18} />
              <div>
                <b>{state.label}</b>
                <div class={`ts-note ${note?.tone ? `is-${note.tone}` : ''}`}>{note?.text ?? t('已发给电脑…')}</div>
              </div>
            </>
          )}
          {state.kind === 'fail' && (
            <>
              <Icon name="alert" size={18} />
              <div>
                <b>{state.error ? t('识别出错') : state.other ? t('拍到的不是立创料袋标签') : t('没读出二维码')}</b>
                <div class="ts-note">
                  {state.error ??
                    (state.other
                      ? t('对准料袋标签上立创的那个二维码（标签左边、带 C 编号的那个）再拍一张。')
                      : t('靠近一点、拿稳，避开反光再拍一张。实在读不出，可以把这张照片发给电脑识别。'))}
                </div>
                {onCode && (
                  <button class="ts-link" onClick={() => setTyping(true)}>
                    {t('二维码糊了？手动输入 C 编号')}
                  </button>
                )}
                {onNoLabel && (
                  <button class="ts-link is-quiet" onClick={onNoLabel}>
                    {t('这袋没有立创标签（淘宝等）')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        )}
      </div>

      <footer class="ts-foot" hidden={typing}>
        {state.kind === 'ok' ? (
          <>
            {hasNext ? (
              <button class="primary" onClick={() => onNext(false)}>
                {t('下一袋')} <Icon name="next" size={18} />
              </button>
            ) : (
              <button class="primary" onClick={onClose}>
                <Icon name="check" size={18} /> {t('回到清单')}
              </button>
            )}
            {onRetry ? (
              <button onClick={onRetry}>
                <Icon name="refresh" size={16} /> {t('重发')}
              </button>
            ) : (
              <button onClick={onShoot}>{t('重拍这袋')}</button>
            )}
          </>
        ) : (
          <>
            <button class="primary" disabled={state.kind === 'decoding'} onClick={onShoot}>
              <Icon name="camera" size={18} /> {state.kind === 'fail' ? t('再拍一张') : t('拍照识别')}
            </button>
            {state.kind === 'fail' && onSendPhoto ? (
              <button onClick={onSendPhoto}>{t('发照片给电脑')}</button>
            ) : (
              <button disabled={!hasNext || state.kind === 'decoding'} onClick={() => onNext(false)}>
                {t('跳过')} <Icon name="next" size={16} />
              </button>
            )}
          </>
        )}
      </footer>
    </div>
  );
}

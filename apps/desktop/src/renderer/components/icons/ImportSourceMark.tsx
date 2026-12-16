import { FALLBACK_IMPORT_SOURCE_MARK, IMPORT_SOURCE_MARKS, IMPORT_SOURCE_NAMES as SOURCE_NAMES } from '@cindy/maker-shared/import-source-marks';
import { PROVIDER_LOGO_PATHS } from '@cindy/model-providers/branding';

import type { ImportSourceId } from '../../../shared/sessionImport';
import { ClaudeMark } from './ClaudeMark';
import { CindyMark } from './CindyMark';
import { CodexMark } from './CodexMark';
import { PiMark } from './PiMark';

export const IMPORT_SOURCE_NAMES = { ...SOURCE_NAMES, 'cindy-official': 'Cindy' };

interface Props {
  source: ImportSourceId;
  size?: number;
  className?: string;
}

export function ImportSourceMark({ source, size = 16, className }: Props) {
  if (source === 'cindy-official') return <CindyMark size={size} className={className} />;
  if (source === 'claude') return <ClaudeMark size={size} className={className} />;
  if (source === 'codex') return <CodexMark size={size} className={className} />;
  if (source === 'pi') return <PiMark size={size} className={className} />;
  const mark = source === 'opencode' || source === 'deepseek'
    ? { viewBox: '0 0 24 24', paths: [PROVIDER_LOGO_PATHS[source]] }
    : (IMPORT_SOURCE_MARKS[source] ?? FALLBACK_IMPORT_SOURCE_MARK);
  return (
    <svg
      width={size}
      height={size}
      viewBox={mark.viewBox}
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <g fill="currentColor" fillRule="evenodd" clipRule="evenodd">
        {mark.paths.map((d, i) => <path key={i} d={d} />)}
      </g>
    </svg>
  );
}

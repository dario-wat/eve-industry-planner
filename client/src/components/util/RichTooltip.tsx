import { ReactElement, ReactNode } from 'react';
import { Box, Divider, Tooltip, Typography } from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';

export type Tier = 'good' | 'middle' | 'bad';

const TIERS: Record<Tier, { label: string; color: string; Icon: typeof CheckCircleOutlineIcon }> = {
  good: { label: 'Good', color: 'success.main', Icon: CheckCircleOutlineIcon },
  middle: { label: 'OK', color: 'warning.main', Icon: RemoveCircleOutlineIcon },
  bad: { label: 'Bad', color: 'error.main', Icon: ErrorOutlineIcon },
};

/** The tier's icon, as in the tooltips' good / OK / bad lines. */
export function TierIcon({ tier, size = 18 }: { tier: Tier; size?: number }) {
  const { color, Icon } = TIERS[tier];
  return <Icon sx={{ color, fontSize: size }} />;
}

export type RichHelp = {
  title: string;
  /** Shown next to the title, e.g. side chips. */
  badges?: ReactNode;
  summary: string;
  /** Labelled lines under the summary, e.g. what each side means. */
  details?: { label: string; color?: string; text: string }[];
  good?: string;
  middle?: string;
  bad?: string;
  /** Small print under a divider, e.g. how the column sorts. */
  footer?: string;
};

export function RichTooltip(props: { help: RichHelp; children: ReactElement }) {
  return (
    <Tooltip
      arrow
      placement="bottom"
      enterDelay={200}
      title={<RichHelpContent help={props.help} />}
      slotProps={{
        tooltip: {
          sx: (theme) => ({
            // Lifted above the page's paper so it doesn't blend into the grid behind it.
            bgcolor: theme.palette.mode === 'dark' ? '#2b313b' : 'background.paper',
            color: 'text.primary',
            border: 1,
            borderColor: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.28)' : '#7ea0c8',
            borderTop: 3,
            borderTopColor: 'primary.main',
            boxShadow: theme.palette.mode === 'dark'
              ? '0 8px 24px rgba(0, 0, 0, 0.7)'
              : '0 6px 18px rgba(0, 0, 0, 0.18)',
            borderRadius: 1.5,
            p: 1.5,
            maxWidth: 340,
          }),
        },
        // The arrow sits on the top edge, so it takes the accent color.
        arrow: { sx: { color: 'primary.main' } },
      }}
    >
      {props.children}
    </Tooltip>
  );
}

function RichHelpContent({ help }: { help: RichHelp }) {
  return (
    <Box sx={{ display: 'grid', gap: 1.25 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 'bold' }}>{help.title}</Typography>
        {help.badges}
      </Box>
      <Typography variant="body2">{help.summary}</Typography>
      {help.details !== undefined && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1, rowGap: 0.5 }}>
          {help.details.map((detail) => (
            <Box key={detail.label} sx={{ display: 'contents' }}>
              <Typography variant="body2" sx={{ fontWeight: 'bold', color: detail.color }}>
                {detail.label}
              </Typography>
              <Typography variant="body2" color="text.secondary">{detail.text}</Typography>
            </Box>
          ))}
        </Box>
      )}
      {(help.good !== undefined || help.middle !== undefined || help.bad !== undefined) && (
        <Box sx={{ display: 'grid', gap: 0.75 }}>
          {help.good !== undefined && <Verdict tier="good" text={help.good} />}
          {help.middle !== undefined && <Verdict tier="middle" text={help.middle} />}
          {help.bad !== undefined && <Verdict tier="bad" text={help.bad} />}
        </Box>
      )}
      {help.footer !== undefined && (
        <>
          <Divider />
          <Typography variant="caption" color="text.secondary">{help.footer}</Typography>
        </>
      )}
    </Box>
  );
}

function Verdict({ tier, text }: { tier: Tier; text: string }) {
  const { label, color } = TIERS[tier];
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
      <Box sx={{ display: 'flex', mt: '1px' }}><TierIcon tier={tier} /></Box>
      <Typography variant="body2">
        <Box component="span" sx={{ color, fontWeight: 'bold' }}>{label}</Box>
        {' · '}
        {text}
      </Typography>
    </Box>
  );
}

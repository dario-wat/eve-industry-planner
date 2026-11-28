import { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';

export default function Stat(props: {
  label: string;
  value: string;
  color?: string;
  tooltip?: ReactNode;
}) {
  return (
    <Tooltip title={props.tooltip ?? ''}>
      <Box sx={{ cursor: props.tooltip ? 'help' : undefined }}>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ lineHeight: 1.2 }}>
          {props.label}
        </Typography>
        <Typography variant="h6" sx={{ lineHeight: 1.2, fontWeight: 'bold', color: props.color }}>
          {props.value}
        </Typography>
      </Box>
    </Tooltip>
  );
}

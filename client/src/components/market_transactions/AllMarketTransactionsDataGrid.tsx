import Box from '@mui/material/Box';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { formatIsk, formatNumber } from 'common/format';
import EveIconAndName from 'components/util/EveIconAndName';
import { format } from 'date-fns';
import { Transaction } from './transactionAggregate';
import { smallGridSx } from 'components/util/dataGridStyles';

const columns: GridColDef<Transaction>[] = [
  {
    field: 'name',
    headerName: 'Item',
    width: 280,
    renderCell: params =>
      <EveIconAndName
        typeId={params.row.typeId}
        categoryId={params.row.categoryId}
        name={params.row.name}
        linkToItem
      />,
  },
  {
    field: 'quantity',
    headerName: 'Quantity',
    type: 'number',
    width: 90,
    valueFormatter: (value: number) => formatNumber(value),
  },
  {
    field: 'unitPrice',
    headerName: 'Unit price',
    type: 'number',
    width: 120,
    valueFormatter: (value: number) => formatNumber(value),
  },
  {
    field: 'total',
    headerName: 'Total',
    description: 'Red for buys, green for sales',
    type: 'number',
    width: 100,
    valueGetter: (_value, row) => row.quantity * row.unitPrice,
    valueFormatter: (value: number) => formatIsk(value),
    renderCell: params =>
      <Box
        component="span"
        sx={{ fontWeight: 'bold', color: params.row.isBuy ? 'error.main' : 'success.main' }}
      >
        {params.formattedValue}
      </Box>,
  },
  {
    field: 'locationName',
    headerName: 'Location',
    width: 350,
  },
  {
    field: 'date',
    headerName: 'Time',
    width: 150,
    valueFormatter: (value: string) => format(new Date(value), 'yyyy.MM.dd - HH:mm'),
  },
  {
    field: 'characterName',
    headerName: 'Character',
    width: 150,
  },
];

export default function AllMarketTransactionsDataGrid(props: { transactions: Transaction[] }) {
  return (
    <DataGrid
      rows={props.transactions}
      columns={columns}
      getRowId={row => row.transactionId}
      autoHeight={false}
      initialState={{
        sorting: { sortModel: [{ field: 'date', sort: 'desc' }] },
      }}
      density="compact"
      disableRowSelectionOnClick
      disableColumnMenu
      sx={smallGridSx}
    />
  );
}

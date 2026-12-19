import Box from '@mui/material/Box';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { formatIsk, formatMaybe, formatNumber, formatShare } from 'common/format';
import EveIconAndName from 'components/util/EveIconAndName';
import { profitColor } from 'components/trade/tradeVisuals';
import { ItemAggregate } from './transactionAggregate';
import { smallGridSx } from 'components/util/dataGridStyles';

function numberColumn(
  field: keyof ItemAggregate,
  headerName: string,
  format: (value: number) => string,
  options: { width?: number; description?: string; signed?: boolean } = {},
): GridColDef<ItemAggregate> {
  return {
    field,
    headerName,
    description: options.description,
    type: 'number',
    width: options.width ?? 90,
    valueFormatter: (value: number | null) => formatMaybe(value, format),
    renderCell: options.signed
      ? params => (
        <Box
          component="span"
          sx={{
            fontWeight: 'bold',
            color: params.value == null ? undefined : profitColor(params.value),
          }}
        >
          {params.formattedValue}
        </Box>
      )
      : undefined,
  };
}

const columns: GridColDef<ItemAggregate>[] = [
  {
    field: 'name',
    headerName: 'Item',
    flex: 1,
    minWidth: 220,
    renderCell: params =>
      <EveIconAndName
        typeId={params.row.typeId}
        categoryId={params.row.categoryId}
        name={params.row.name}
        linkToItem
      />,
  },
  numberColumn('bought', 'Bought', value => formatNumber(value), { width: 80 }),
  numberColumn('sold', 'Sold', value => formatNumber(value), { width: 80 }),
  numberColumn('netQuantity', 'Net qty', value => formatNumber(value), {
    width: 80,
    description: 'Bought minus sold in this range. Negative when older stock was sold.',
  }),
  numberColumn('avgBuy', 'Avg buy', formatIsk, { description: 'Average buy price in this range' }),
  numberColumn('avgSell', 'Avg sell', formatIsk, { description: 'Average sell price in this range' }),
  numberColumn('avgCost', 'Avg cost', formatIsk, {
    description:
      'What the sold units cost per unit, with buy fees, from the oldest earlier purchases, '
      + 'including ones before this range.',
  }),
  numberColumn('heldValue', 'Held value', formatIsk, {
    width: 95,
    description: 'Net quantity at the average buy price, when more was bought than sold.',
  }),
  numberColumn('fees', 'Fees', formatIsk, {
    description:
      'Sales tax on this item\'s sales, plus broker fees and structure tax: of its orders where '
      + 'a fee could be tied to its order, including units that never filled, and otherwise a '
      + 'share of the month\'s other fees by ISK traded.',
  }),
  numberColumn('netProfit', 'Net profit', formatIsk, {
    width: 100,
    signed: true,
    description:
      'Sales minus fees and the cost of the oldest earlier purchases, including ones before this '
      + 'range, minus the fees of its order units that never filled. Units sold without an '
      + 'earlier purchase (loot, built items) are left out; empty when none were matched.',
  }),
  numberColumn('margin', 'Margin', formatShare, {
    width: 75,
    signed: true,
    description: 'Net profit as a share of the sales it covers (units matched to a purchase).',
  }),
];

/** One row per traded item. */
export default function AggregatedTransactionsDataGrid(props: { items: ItemAggregate[] }) {
  return (
    <DataGrid
      rows={props.items}
      columns={columns}
      getRowId={row => row.typeId}
      autoHeight={false}
      initialState={{
        sorting: { sortModel: [{ field: 'netProfit', sort: 'desc' }] },
      }}
      density="compact"
      disableRowSelectionOnClick
      disableColumnMenu
      sx={smallGridSx}
    />
  );
}

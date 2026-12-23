import { useEffect, useMemo, useState } from "react";
import { Search, ShieldCheck } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import BulkActionToolbar from "../components/BulkActionToolbar";
import PageTitle from "../components/PageTitle";
import RecordTablePagination from "../components/RecordTablePagination";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import useRecordSelection from "../hooks/useRecordSelection";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

const PAGE_SIZE = 50;

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export default function AuditHistoryPage() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const selection = useRecordSelection();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.get("/api/dashboard/audit", {
      params: { search, offset: page * PAGE_SIZE, limit: PAGE_SIZE },
    }).then(({ data }) => {
      if (!active) return;
      setItems(data.items);
      setTotal(data.total);
      selection.clear();
    }).catch(requestError => {
      if (!active) return;
      setItems([]);
      setTotal(0);
      setError(requestError.response?.data?.detail || "Could not load protected audit history.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [search, page]);

  const selectedItems = useMemo(
    () => items.filter(item => selection.has(item.id)),
    [items, selection.selectedIds],
  );
  const pageIds = items.map(item => item.id);
  const { allPageSelected, partiallyPageSelected } = selection.getPageState(pageIds);

  const exportSelected = () => {
    if (!selectedItems.length) return;
    const rows = [
      ["ID", "Action", "Details", "Timestamp UTC", "Archived from dashboard feed"],
      ...selectedItems.map(item => [
        item.id,
        item.action,
        item.details,
        item.created_at,
        item.archived_from_dashboard_feed ? "Yes" : "No",
      ]),
    ];
    const csv = rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "pixeltrace-audit-history.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppLayout>
      <PageTitle
        eyebrow="PROTECTED RECORDS"
        title="Audit History"
        description="Review and export immutable source audit events. Audit history is protected and unrestricted deletion is not permitted."
        action={<span className="audit-retention-label"><ShieldCheck size={15} /> Protected · deletion disabled</span>}
      />
      {error && <div className="status-message" role="alert">{error}</div>}
      <section className="panel audit-history-panel">
        <div className="audit-toolbar">
          <label className="search audit-search">
            <Search size={16} />
            <input
              aria-label="Search audit history"
              placeholder="Search action or details"
              value={search}
              onChange={event => { setSearch(event.target.value); setPage(0); }}
            />
          </label>
          <span className="evidence-result-count">{total.toLocaleString()} retained event(s)</span>
        </div>

        <BulkActionToolbar
          selectedCount={selection.selectedCount}
          recordLabel="audit event"
          onExportSelected={exportSelected}
          exportLabel="Export Selected CSV"
          onClear={selection.clear}
        />

        <div className="table-scroll">
          <table className="audit-table">
            <thead>
              <tr>
                <th className="checkbox-col">
                  <SelectAllCheckbox
                    checked={allPageSelected}
                    indeterminate={partiallyPageSelected}
                    onChange={() => selection.togglePage(pageIds)}
                    label="Select all audit records on this page"
                  />
                </th>
                <th>Action</th>
                <th>Record details</th>
                <th>Occurred (IST)</th>
                <th>Feed status</th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id} className={selection.has(item.id) ? "row-selected" : ""}>
                  <td className="checkbox-col">
                    <input
                      className="history-checkbox"
                      type="checkbox"
                      aria-label={`Select audit event ${item.id}`}
                      checked={selection.has(item.id)}
                      onChange={() => selection.toggle(item.id)}
                    />
                  </td>
                  <td><span className="audit-action">{item.action.replaceAll("_", " ")}</span><small className="evidence-identifier">Event #{item.id}</small></td>
                  <td className="audit-details">{item.details}</td>
                  <td>{formatTimestamp(item.created_at)}</td>
                  <td><span className={`badge ${item.archived_from_dashboard_feed ? "audit-archived" : "audit-visible"}`}>{item.archived_from_dashboard_feed ? "Archived from feed" : "Visible in feed"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && <div className="empty">{loading ? "Loading retained audit records…" : "No audit events match this search."}</div>}
        <RecordTablePagination
          total={total}
          page={page}
          pageSize={PAGE_SIZE}
          loading={loading}
          label="events"
          onPageChange={setPage}
        />
      </section>
    </AppLayout>
  );
}

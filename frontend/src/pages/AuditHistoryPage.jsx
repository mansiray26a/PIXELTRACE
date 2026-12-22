import { useEffect, useMemo, useState } from "react";
import { Download, Search, ShieldCheck } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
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
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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
      setSelectedIds(new Set());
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
    () => items.filter(item => selectedIds.has(item.id)),
    [items, selectedIds],
  );
  const selectedOnPage = items.filter(item => selectedIds.has(item.id)).length;
  const allPageSelected = items.length > 0 && selectedOnPage === items.length;
  const partiallySelected = selectedOnPage > 0 && !allPageSelected;

  const togglePageSelection = () => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (allPageSelected) items.forEach(item => next.delete(item.id));
      else items.forEach(item => next.add(item.id));
      return next;
    });
  };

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

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppLayout>
      <PageTitle
        eyebrow="PROTECTED RECORDS"
        title="Audit History"
        description="Review and export immutable source audit events. Hiding dashboard activity does not remove these records."
        action={<span className="audit-retention-label"><ShieldCheck size={15} /> Retained · no deletion controls</span>}
      />
      {error && <div className="status-message" role="alert">{error}</div>}
      <section className="panel audit-history-panel">
        <div className="audit-toolbar">
          <label className="search audit-search">
            <Search size={16} />
            <input aria-label="Search audit history" placeholder="Search action or details" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
          </label>
          <div className="audit-toolbar-actions">
            <span>{total.toLocaleString()} retained event(s)</span>
            <button className="button ghost compact" disabled={!selectedItems.length} onClick={exportSelected}>
              <Download size={14} /> Export Selected ({selectedItems.length})
            </button>
            <button className="button ghost compact" disabled={!selectedItems.length} onClick={() => setSelectedIds(new Set())}>Clear Selection</button>
          </div>
        </div>
        <div className="table-scroll">
          <table className="audit-table">
            <thead>
              <tr>
                <th><SelectAllCheckbox checked={allPageSelected} indeterminate={partiallySelected} onChange={togglePageSelection} label="Select all audit records on this page" /></th>
                <th>Action</th><th>Record details</th><th>Occurred (UTC)</th><th>Feed status</th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id}>
                  <td><input className="history-checkbox" type="checkbox" aria-label={`Select audit event ${item.id}`} checked={selectedIds.has(item.id)} onChange={() => setSelectedIds(current => {
                    const next = new Set(current);
                    if (next.has(item.id)) next.delete(item.id);
                    else next.add(item.id);
                    return next;
                  })} /></td>
                  <td><span className="audit-action">{item.action.replaceAll("_", " ")}</span><small>Event #{item.id}</small></td>
                  <td className="audit-details">{item.details}</td>
                  <td>{formatTimestamp(item.created_at)}</td>
                  <td><span className={`badge ${item.archived_from_dashboard_feed ? "audit-archived" : "audit-visible"}`}>{item.archived_from_dashboard_feed ? "Archived from feed" : "Visible in feed"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && <div className="empty">{loading ? "Loading retained audit records…" : "No audit events match this search."}</div>}
        <footer className="table-pagination">
          <span>Page {page + 1} of {pageCount}</span>
          <div>
            <button className="button ghost compact" disabled={page === 0 || loading} onClick={() => setPage(current => current - 1)}>Previous</button>
            <button className="button ghost compact" disabled={page + 1 >= pageCount || loading} onClick={() => setPage(current => current + 1)}>Next</button>
          </div>
        </footer>
      </section>
    </AppLayout>
  );
}

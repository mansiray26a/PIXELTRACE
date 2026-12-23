import { ChevronLeft, ChevronRight } from "lucide-react";

export default function RecordTablePagination({
  total,
  page,
  pageSize,
  loading = false,
  label = "records",
  onPageChange,
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const start = total ? currentPage * pageSize + 1 : 0;
  const end = Math.min((currentPage + 1) * pageSize, total);

  return (
    <footer className="table-pagination">
      <span>
        Showing {start.toLocaleString()}–{end.toLocaleString()} of {total.toLocaleString()} {label}
        {" · "}Page {currentPage + 1} of {pageCount}
      </span>
      <div className="table-pagination-buttons">
        <button
          className="button ghost compact"
          type="button"
          disabled={currentPage === 0 || loading}
          onClick={() => onPageChange(currentPage - 1)}
        >
          <ChevronLeft size={14} />
          Previous
        </button>
        <button
          className="button ghost compact"
          type="button"
          disabled={currentPage + 1 >= pageCount || loading}
          onClick={() => onPageChange(currentPage + 1)}
        >
          Next
          <ChevronRight size={14} />
        </button>
      </div>
    </footer>
  );
}

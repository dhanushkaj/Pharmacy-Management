import React, { useEffect, useMemo, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../utill/api";

function useDebounced(value, delay = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

function generateProductCode() {
  const letters =
    String.fromCharCode(65 + Math.floor(Math.random() * 26)) +
    String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(Math.floor(1000 + Math.random() * 9000));
  return letters + digits;
}

const createEmptyProductForm = (supplierId = "") => ({
  productCode: "",
  name: "",
  genericName: "",
  categoryId: "",
  supplierId,
  expiryDate: "",
  description: "",
  barcode: "",
  minStock: "",
  maxStock: "",
  maxDiscount: "",
  patientInstructions: "",
  binLocation: "",
  packSize: "",
});

const PurchaseOrder = () => {
  const navigate = useNavigate();

  // Header
  const [supplierId, setSupplierId] = useState("");
  const [neededDate, setNeededDate] = useState("");

  // Suppliers
  const [suppliers, setSuppliers] = useState([]);
  const [loadingSup, setLoadingSup] = useState(false);
  const [err, setErr] = useState("");

  // Product search
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounced(query, 300);
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Selected product + quantity
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [qty, setQty] = useState("");

  // Keyboard navigation for product dropdown
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const dropdownRef = useRef(null);
  const itemsRef = useRef([]);

  // Items in this PO
  const [items, setItems] = useState([]);

  // Quick Product Creation Modal state
  const [showProductModal, setShowProductModal] = useState(false);
  const [categories, setCategories] = useState([]);
  const [newProduct, setNewProduct] = useState(() => createEmptyProductForm());
  const [creatingProduct, setCreatingProduct] = useState(false);

  // --------- ROLE GATE (reworked)
  function readJwtRoles(jwtToken) {
    try {
      if (!jwtToken || !jwtToken.includes(".")) return [];
      const base64 = jwtToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const json = atob(base64);
      const payload = JSON.parse(json);
      const raw =
        payload.roles ??
        payload.authorities ??
        payload.scopes ??
        payload.scope ??
        payload.role ??
        [];
      if (Array.isArray(raw)) return raw;
      if (typeof raw === "string") return raw.split(/[ ,;]+/);
      return [];
    } catch {
      return [];
    }
  }

  function normalizeRole(r) {
    return String(r)
      .toLowerCase()
      .replace(/^role_/, "")      // ROLE_ADMIN -> admin
      .replace(/^super_/, "admin"); // SUPER_ADMIN -> admin
  }

  function readLocalRoles() {
    const rolesStr = localStorage.getItem("roles") || "";
    let list = [];
    try {
      const parsed = JSON.parse(rolesStr);
      if (Array.isArray(parsed)) list = parsed;
      else if (parsed) list = [parsed];
    } catch {
      list = rolesStr.split(/[ ,;]+/).filter(Boolean);
    }
    return list;
  }

  function getAllRoles() {
    const fromStorage = readLocalRoles();
    const fromJwt = [];  // Token is in HTTP-only cookie, can't read roles from it
    const all = [...fromStorage, ...fromJwt].map(normalizeRole);
    return Array.from(new Set(all)); // de-dupe
  }

  const isAllowed = useMemo(() => {
    const roles = getAllRoles();
    const allowedSet = new Set(["admin"]);
    return roles.some((r) => allowedSet.has(r));
    // re-evaluate when local roles change
  }, [localStorage.getItem("roles")]);
  // --------- END ROLE GATE

  // --- Load categories for product modal
  useEffect(() => {
    let abort = false;
    async function loadCategories() {
      try {
        const data = await api('/api/categories');
        if (!abort) setCategories(Array.isArray(data) ? data : []);
      } catch (e) {
        console.error("Failed to load categories:", e.message);
      }
    }
    loadCategories();
    return () => {
      abort = true;
    };
  }, []);

  // --- Load suppliers
  useEffect(() => {
    let abort = false;
    async function load() {
      setLoadingSup(true);
      setErr("");
      try {
        const data = await api('/api/suppliers');
        if (!abort) setSuppliers(Array.isArray(data) ? data : []);
      } catch (e) {
        if (!abort) setErr(e.message);
      } finally {
        if (!abort) setLoadingSup(false);
      }
    }
    load();
    return () => {
      abort = true;
    };
  }, []);

  // --- Product search (by name/generic/productCode on backend)
  // Also handle QTY*PRODUCT format (e.g., "12*baby nappy")
  useEffect(() => {
    let abort = false;
    async function search() {
      if (!debouncedQuery || debouncedQuery.trim().length < 2) {
        setResults([]);
        itemsRef.current = [];
        return;
      }
      
      // Parse QTY*PRODUCT format
      let searchTerm = debouncedQuery.trim();
      let extractedQty = "";
      
      // Check for "QTY*PRODUCT" or "PRODUCT*QTY" format
      if (searchTerm.includes('*')) {
        const parts = searchTerm.split('*');
        if (parts.length === 2) {
          const part1 = parts[0].trim();
          const part2 = parts[1].trim();
          
          // First part is number
          if (!isNaN(part1) && part1.length > 0) {
            extractedQty = part1;
            searchTerm = part2;
          }
          // Second part is number
          else if (!isNaN(part2) && part2.length > 0) {
            extractedQty = part2;
            searchTerm = part1;
          }
        }
      }
      
      if (extractedQty) {
        setQty(extractedQty);
      }
      
      if (!searchTerm || searchTerm.length < 2) {
        setResults([]);
        itemsRef.current = [];
        return;
      }
      
      setSearching(true);
      try {
        const data = await api(`/api/products/search?q=${encodeURIComponent(searchTerm)}`);
        if (!abort) {
          setResults(Array.isArray(data) ? data : []);
          setHighlightedIndex(-1);
          itemsRef.current = [];
        }
      } catch {
        if (!abort) setResults([]);
      } finally {
        if (!abort) setSearching(false);
      }
    }
    search();
    return () => {
      abort = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);

  // Keyboard navigation for product dropdown
  const handleProductSearch_KeyDown = (e) => {
    if (!results.length) return;

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setHighlightedIndex((prev) =>
          prev < results.length - 1 ? prev + 1 : prev
        );
        break;
      case "ArrowUp":
        e.preventDefault();
        setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : -1));
        break;
      case "Enter":
        e.preventDefault();
        if (highlightedIndex >= 0 && results[highlightedIndex]) {
          if (isAllowed) {
            handleSelectProduct(results[highlightedIndex]);
          }
        }
        break;
      case "Escape":
        e.preventDefault();
        setResults([]);
        setHighlightedIndex(-1);
        break;
      default:
        break;
    }
  };

  // Auto-scroll highlighted item into view
  useEffect(() => {
    if (highlightedIndex >= 0 && itemsRef.current[highlightedIndex]) {
      itemsRef.current[highlightedIndex].scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [highlightedIndex]);

  const canAdd = useMemo(
    () => Boolean(selectedProduct && qty && Number(qty) > 0),
    [selectedProduct, qty]
  );

  function handleSelectProduct(product) {
    if (!isAllowed) return;

    // If qty was parsed from search (e.g., "13*baby"), auto-add to grid
    if (qty && Number(qty) > 0) {
      const exists = items.find((i) => i.productId === product.productId);
      if (exists) {
        setItems((list) =>
          list.map((i) =>
            i.productId === product.productId
              ? { ...i, quantity: Number(i.quantity) + Number(qty) }
              : i
          )
        );
      } else {
        setItems((list) => [
          ...list,
          {
            productId: product.productId,
            productName: product.name,
            productCode: product.productCode || "-",
            quantity: Number(qty),
          },
        ]);
      }
      // Clear fields after auto-add
      setSelectedProduct(null);
      setQuery("");
      setQty("");
      setResults([]);
      setHighlightedIndex(-1);
      itemsRef.current = [];
    } else {
      // No qty parsed, just select the product for manual qty entry
      setSelectedProduct(product);
      setResults([]);
      setHighlightedIndex(-1);
    }
  }

  function addItem() {
    if (!canAdd) return;
    const exists = items.find((i) => i.productId === selectedProduct.productId);
    if (exists) {
      setItems((list) =>
        list.map((i) =>
          i.productId === selectedProduct.productId
            ? { ...i, quantity: Number(i.quantity) + Number(qty) }
            : i
        )
      );
    } else {
      setItems((list) => [
        ...list,
        {
          productId: selectedProduct.productId,
          productName: selectedProduct.name,
          productCode: selectedProduct.productCode || "-",
          quantity: Number(qty),
        },
      ]);
    }
    setSelectedProduct(null);
    setQuery("");
    setQty("");
    setResults([]);
    setHighlightedIndex(-1);
    itemsRef.current = [];
  }

  function removeItem(pid) {
    setItems((list) => list.filter((i) => i.productId !== pid));
  }

  function formatCurrency(value) {
    if (!value) return "0.00";
    return parseFloat(value).toFixed(2);
  }

  async function handleSubmit(e) {
    e.preventDefault();

    // Block not allowed
    if (!isAllowed) {
      setErr("Only Admin can create a Purchase Order");
      return;
    }

    if (!supplierId) return alert("Please select a supplier");
    if (items.length === 0) return alert("Please add at least one product");

    const supName =
      suppliers.find((s) => String(s.supplierId) === String(supplierId))?.name || "";
    const confirm = window.confirm(
      `Create Purchase Order?\n\nSupplier: ${supName}\nNeeded Date: ${neededDate}\nItems: ${items.length}`
    );
    if (!confirm) return;

    try {
      const payload = {
        supplierId: Number(supplierId),
        neededDate,
        items: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
        })),
      };

      const data = await api('/api/purchase-orders', {
        method: 'POST',
        body: payload,
      });

      navigate(`/purchase-order/${data.id}`, {
        state: { po: data },
        replace: true,
      });
    } catch (e2) {
      setErr(e2.message || "Failed to submit purchase order");
    }
  }

  // --- Open product modal
  function openProductModal() {
    setNewProduct(createEmptyProductForm(supplierId));
    setShowProductModal(true);
  }

  // --- Close product modal
  function closeProductModal() {
    setShowProductModal(false);
    setNewProduct(createEmptyProductForm(supplierId));
  }

  // --- Create new product
  async function handleCreateProduct(e) {
    e.preventDefault();
    
    if (!newProduct.name.trim()) return alert("Product name is required");
    if (!newProduct.categoryId) return alert("Category is required");

    setCreatingProduct(true);
    try {
      const productCode = newProduct.productCode.trim() || generateProductCode();
      // Auto-generate barcode if blank
      const barcode = newProduct.barcode?.trim() || String(Math.floor(100000000000 + Math.random() * 900000000000));
      const payload = {
        productCode,
        name: newProduct.name.trim(),
        genericName: newProduct.genericName.trim() || null,
        categoryId: Number(newProduct.categoryId),
        supplierId: newProduct.supplierId ? Number(newProduct.supplierId) : null,
        expiryDate: newProduct.expiryDate || null,
        description: newProduct.description.trim() || null,
        barcode,
        minStock: newProduct.minStock === "" ? null : Number(newProduct.minStock),
        maxStock: newProduct.maxStock === "" ? null : Number(newProduct.maxStock),
        maxDiscount: newProduct.maxDiscount === "" ? null : Number(newProduct.maxDiscount),
        patientInstructions: newProduct.patientInstructions.trim() || null,
        binLocation: newProduct.binLocation.trim() || null,
        packSize: newProduct.packSize.trim() || null,
      };

      const data = await api('/api/products', {
        method: 'POST',
        body: payload,
      });

      // Close modal
      closeProductModal();

      // Auto-select the newly created product
      setSelectedProduct({
        productId: data.productId,
        name: data.name,
        productCode: data.productCode,
        genericName: data.genericName || "",
      });
      setQuery("");
      setResults([]);

      alert(`Product "${data.name}" created successfully!`);
    } catch (e) {
      alert(`Failed to create product: ${e.message}`);
    } finally {
      setCreatingProduct(false);
    }
  }

  function updateQty(productId, value) {
    const n = Number(value) || 0;
    
    // If user tries to set to 0 or below, delete the item
    if (n <= 0) {
      removeItem(productId);
      return;
    }
    
    setItems((list) =>
      list.map((it) => (it.productId === productId ? { ...it, quantity: n } : it))
    );
  }

  function decreaseQty(productId) {
    const item = items.find(i => i.productId === productId);
    if (!item) return;
    
    if (item.quantity > 1) {
      updateQty(productId, item.quantity - 1);
    } else {
      removeItem(productId);
    }
  }

  async function safeJson(res) {
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { message: text };
    }
  }

  return (
    <div style={{ padding: 24 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h2>Create Purchase Order</h2>
        <button
          type="button"
          onClick={() => navigate("/purchase-orders")}
          style={{
            padding: "7px 14px",
            borderRadius: 6,
            border: "1px solid #ccc",
            background: "#fff",
          }}
        >
          View All Purchase Orders
        </button>
      </div>

      {err && <div style={{ color: "crimson", marginBottom: 12 }}>{err}</div>}

      {/* Banner for users who are not admin/manager */}
      {!isAllowed && (
        <div
          style={{
            marginBottom: 12,
            padding: 12,
            border: "1px solid #f0c36d",
            background: "#fff8e5",
            borderRadius: 6,
            color: "#7a5d00",
          }}
        >
          Only Admin can create a Purchase Order
        </div>
      )}

      <form onSubmit={handleSubmit}>
        {/* Header */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 24,
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", minWidth: 240 }}>
            <label style={{ marginBottom: 6 }}>Supplier *</label>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              required
              disabled={loadingSup || !isAllowed}
              style={{ padding: 8 }}
            >
              <option value="">Select Supplier</option>
              {suppliers.map((s) => (
                <option key={s.supplierId} value={s.supplierId}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", flexDirection: "column", minWidth: 220 }}>
            <label style={{ marginBottom: 6 }}>When Stock Needed</label>
            <input
              type="date"
              value={neededDate}
              onChange={(e) => setNeededDate(e.target.value)}
              style={{ padding: 8 }}
              disabled={!isAllowed}
            />
          </div>
        </div>

        <hr />

        {/* Product search + add */}
        <h3 style={{ marginTop: 24 }}>Add Products</h3>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 16,
            alignItems: "flex-start",
            marginTop: 8,
          }}
        >
          <div style={{ minWidth: 240, flex: 2, position: "relative" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <label style={{ display: "block" }}>
                Search by name / generic / code
              </label>
              <button
                type="button"
                onClick={openProductModal}
                disabled={!isAllowed}
                style={{
                  padding: "4px 12px",
                  background: "#1890ff",
                  color: "#fff",
                  border: "none",
                  borderRadius: 4,
                  fontSize: 13,
                  cursor: isAllowed ? "pointer" : "not-allowed",
                  opacity: isAllowed ? 1 : 0.6,
                }}
                title="Create new product"
              >
                + New Product
              </button>
            </div>
            <input
              placeholder="Type at least 2 characters… (↑↓ to navigate, Enter to select, Esc to close)"
              value={selectedProduct ? selectedProduct.name : query}
              onChange={(e) => {
                setSelectedProduct(null);
                setQuery(e.target.value);
              }}
              onKeyDown={handleProductSearch_KeyDown}
              style={{ padding: 8, width: "100%" }}
              disabled={!isAllowed}
            />
            {!selectedProduct && results.length > 0 && (
              <div
                ref={dropdownRef}
                style={{
                  position: "absolute",
                  zIndex: 10,
                  background: "#fff",
                  border: "2px solid #1890ff",
                  borderRadius: 6,
                  width: "100%",
                  maxHeight: 240,
                  overflowY: "auto",
                  marginTop: 4,
                  boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)",
                }}
              >
                {results.map((r, index) => {
                  const isHighlighted = index === highlightedIndex;
                  return (
                    <div
                      key={r.productId}
                      ref={(el) => {
                        if (el) itemsRef.current[index] = el;
                      }}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onClick={() => handleSelectProduct(r)}
                      style={{
                        padding: 12,
                        cursor: isAllowed ? "pointer" : "not-allowed",
                        opacity: isAllowed ? 1 : 0.6,
                        background: isHighlighted ? "#e6f7ff" : "#fff",
                        borderLeft: isHighlighted ? "4px solid #1890ff" : "4px solid transparent",
                        transition: "background-color 0.15s ease",
                      }}
                      title={`${r.name} (${r.productCode || "-"})`}
                    >
                      <div style={{ fontWeight: 600, color: "#000" }}>{r.name}</div>
                      <div style={{ fontSize: 12, color: "#666", marginTop: 2 }}>
                        {r.genericName || "-"} • Code: {r.productCode || "-"}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {searching && (
              <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>Searching…</div>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", minWidth: 120, flex: 1, marginLeft: 12 }}>
            <label style={{ marginBottom: 6 }}>Quantity *</label>
            <input
              type="number"
              min="1"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              style={{ padding: 8 }}
              disabled={!isAllowed}
            />
          </div>

          <div style={{ alignSelf: "flex-end", marginLeft: 12 }}>
            <button
              type="button"
              onClick={addItem}
              disabled={!canAdd || !isAllowed}
              style={{
                padding: "8px 16px",
                background: "#43ea7a",
                color: "#000",
                border: "1px solid #0c0",
                borderRadius: 6,
              }}
            >
              Add
            </button>
          </div>
        </div>

        {/* Items table */}
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            marginTop: 16,
            background: "#fafafa",
          }}
        >
          <thead>
            <tr style={{ background: "#f0f0f0" }}>
              <th style={{ padding: 8, border: "1px solid #ddd" }}>Product</th>
              <th style={{ padding: 8, border: "1px solid #ddd" }}>Code</th>
              <th style={{ padding: 8, border: "1px solid #ddd" }}>Quantity</th>
              <th style={{ padding: 8, border: "1px solid #ddd" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.productId}>
                <td style={{ padding: 8, border: "1px solid #eee" }}>{i.productName}</td>
                <td style={{ padding: 8, border: "1px solid #eee" }}>{i.productCode}</td>
                <td style={{ padding: 8, border: "1px solid #eee", width: 140 }}>
                  <input
                    type="number"
                    min="0"
                    value={i.quantity === 0 ? '' : i.quantity}
                    onChange={(e) => {
                      const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                      if (!isNaN(val)) {
                        updateQty(i.productId, val);
                      }
                    }}
                    onFocus={(e) => e.target.select()}
                    style={{ width: "100%", padding: 4 }}
                    disabled={!isAllowed}
                  />
                </td>
                <td style={{ padding: 8, border: "1px solid #eee" }}>
                  <button
                    onClick={() => decreaseQty(i.productId)}
                    title={i.quantity > 1 ? "Decrease quantity" : "Remove item"}
                    style={{
                      background: "#ff6b6b",
                      color: "#fff",
                      border: "none",
                      borderRadius: 4,
                      padding: "6px 12px",
                    }}
                    disabled={!isAllowed}
                  >
                    {i.quantity > 1 ? "−" : "✕"}
                  </button>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={4} style={{ padding: 12, textAlign: "center" }}>
                  No products added
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <button
          type="submit"
          style={{
            marginTop: 24,
            padding: "8px 18px",
            background: "#43ea7a",
            color: "#000",
            border: "1px solid #0c0",
            borderRadius: 6,
          }}
          disabled={!isAllowed}
        >
          Submit Purchase Order
        </button>
      </form>

      {/* Quick Product Creation Modal */}
      {showProductModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0, 0, 0, 0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
          onClick={closeProductModal}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 8,
              padding: 24,
              width: "90%",
              maxWidth: 500,
              maxHeight: "80vh",
              overflowY: "auto",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ marginTop: 0, marginBottom: 24 }}>Create New Product</h2>
            <form onSubmit={handleCreateProduct}>
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Product Code
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    value={newProduct.productCode}
                    onChange={(e) =>
                      setNewProduct({ ...newProduct, productCode: e.target.value.toUpperCase() })
                    }
                    placeholder="Auto-generate if empty"
                    pattern="[A-Za-z]{2}[0-9]{4}"
                    title="Use 2 letters followed by 4 digits, e.g., AB1234"
                    maxLength={6}
                    style={{ flex: 1, padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                    disabled={creatingProduct}
                  />
                  <button
                    type="button"
                    onClick={() => setNewProduct({ ...newProduct, productCode: generateProductCode() })}
                    style={{ padding: "8px 12px", borderRadius: 4, border: "1px solid #1890ff", background: "#1890ff", color: "#fff" }}
                    disabled={creatingProduct}
                  >
                    Auto
                  </button>
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Product Name *
                </label>
                <input
                  type="text"
                  value={newProduct.name}
                  onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                  placeholder="e.g., Paracetamol 500mg"
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                  required
                />
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Category *
                </label>
                <select
                  value={newProduct.categoryId}
                  onChange={(e) =>
                    setNewProduct({ ...newProduct, categoryId: e.target.value })
                  }
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                  required
                >
                  <option value="">-- Select Category --</option>
                  {categories.map((cat) => (
                    <option key={cat.categoryId} value={cat.categoryId}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Generic Name
                </label>
                <input
                  type="text"
                  value={newProduct.genericName}
                  onChange={(e) => setNewProduct({ ...newProduct, genericName: e.target.value })}
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                />
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Supplier
                </label>
                <select
                  value={newProduct.supplierId}
                  onChange={(e) => setNewProduct({ ...newProduct, supplierId: e.target.value })}
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                >
                  <option value="">Select Supplier</option>
                  {suppliers.map((supplier) => (
                    <option key={supplier.supplierId} value={supplier.supplierId}>
                      {supplier.name}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Expiry Date
                </label>
                <input
                  type="date"
                  value={newProduct.expiryDate}
                  onChange={(e) => setNewProduct({ ...newProduct, expiryDate: e.target.value })}
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                />
              </div>

              <div style={{ marginBottom: 24 }}>
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                    Barcode
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type="text"
                      value={newProduct.barcode}
                      onChange={(e) => setNewProduct({ ...newProduct, barcode: e.target.value })}
                      placeholder="Auto-generated if blank"
                      style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                      disabled={creatingProduct}
                    />
                    <button
                      type="button"
                      onClick={() => setNewProduct({ ...newProduct, barcode: String(Math.floor(100000000000 + Math.random() * 900000000000)) })}
                      style={{ padding: "8px 12px", borderRadius: 4, border: "1px solid #1890ff", background: "#1890ff", color: "#fff" }}
                      disabled={creatingProduct}
                    >
                      Generate Barcode
                    </button>
                  </div>
                </div>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Description
                </label>
                <textarea
                  value={newProduct.description}
                  onChange={(e) =>
                    setNewProduct({ ...newProduct, description: e.target.value })
                  }
                  placeholder="Optional product description"
                  rows={3}
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
                <div>
                  <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                    Min Stock
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={newProduct.minStock}
                    onChange={(e) => setNewProduct({ ...newProduct, minStock: e.target.value })}
                    style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                    disabled={creatingProduct}
                  />
                </div>
                <div>
                  <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                    Max Stock
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={newProduct.maxStock}
                    onChange={(e) => setNewProduct({ ...newProduct, maxStock: e.target.value })}
                    style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                    disabled={creatingProduct}
                  />
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Max Discount %
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={newProduct.maxDiscount}
                  onChange={(e) => setNewProduct({ ...newProduct, maxDiscount: e.target.value })}
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                />
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                  Patient Instructions
                </label>
                <input
                  type="text"
                  value={newProduct.patientInstructions}
                  onChange={(e) => setNewProduct({ ...newProduct, patientInstructions: e.target.value })}
                  placeholder="e.g., after meals"
                  style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                  disabled={creatingProduct}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
                <div>
                  <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                    Bin Location
                  </label>
                  <input
                    type="text"
                    value={newProduct.binLocation}
                    onChange={(e) => setNewProduct({ ...newProduct, binLocation: e.target.value })}
                    placeholder="A1-03"
                    style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                    disabled={creatingProduct}
                  />
                </div>
                <div>
                  <label style={{ display: "block", marginBottom: 6, fontWeight: 600 }}>
                    Pack Size
                  </label>
                  <input
                    type="text"
                    value={newProduct.packSize}
                    onChange={(e) => setNewProduct({ ...newProduct, packSize: e.target.value })}
                    placeholder="e.g. 10x10"
                    style={{ width: "100%", padding: 8, borderRadius: 4, border: "1px solid #ddd" }}
                    disabled={creatingProduct}
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={closeProductModal}
                  disabled={creatingProduct}
                  style={{
                    padding: "8px 16px",
                    background: "#f0f0f0",
                    color: "#333",
                    border: "1px solid #ddd",
                    borderRadius: 4,
                    cursor: creatingProduct ? "not-allowed" : "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingProduct}
                  style={{
                    padding: "8px 16px",
                    background: creatingProduct ? "#ccc" : "#1890ff",
                    color: "#fff",
                    border: "none",
                    borderRadius: 4,
                    cursor: creatingProduct ? "not-allowed" : "pointer",
                  }}
                >
                  {creatingProduct ? "Creating..." : "Create Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default PurchaseOrder;

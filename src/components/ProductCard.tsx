import React, { useState } from 'react';
import { Package, Plus, Check } from 'lucide-react';
import type { StorefrontCatalogItem, StorefrontPackagingOption } from '../types/storefront';

interface ProductCardProps {
  product: StorefrontCatalogItem;
  onAddToCart: (
    product: StorefrontCatalogItem,
    selectedUnit: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ) => void;
}

export const ProductCard: React.FC<ProductCardProps> = ({ product, onAddToCart }) => {
  const baseUnit = product.baseUnit || product.unit || 'Piece';
  const basePrice = Number(product.salePrice) || 0;

  const validPkgs: StorefrontPackagingOption[] = (product.packagingUnits || []).filter(
    (p) => p && p.unitName && Number(p.conversionQty) > 0 && p.allowSale !== false
  );

  const unitsList = [
    {
      unitName: baseUnit,
      conversionQty: 1,
      salePrice: basePrice,
    },
    ...validPkgs.map((p) => ({
      unitName: p.unitName,
      conversionQty: Number(p.conversionQty),
      salePrice: Number(p.salePrice) > 0 ? Number(p.salePrice) : basePrice * Number(p.conversionQty),
    })),
  ];

  const [selectedUnitIdx, setSelectedUnitIdx] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [addedAnim, setAddedAnim] = useState(false);

  const activeUnit = unitsList[selectedUnitIdx] || unitsList[0];
  const currentStock = Number(product.currentStock) || 0;
  const isOutOfStock = currentStock <= 0;
  const isLowStock = !isOutOfStock && currentStock <= 5;

  const maxAllowedUnits = Math.floor(currentStock / activeUnit.conversionQty);
  const effectiveMax = Math.max(0, maxAllowedUnits);

  const handleAdd = () => {
    if (isOutOfStock || effectiveMax <= 0) return;
    const qtyToAdd = Math.min(Math.max(1, quantity), effectiveMax);
    onAddToCart(product, activeUnit.unitName, activeUnit.conversionQty, activeUnit.salePrice, qtyToAdd);
    setAddedAnim(true);
    setTimeout(() => setAddedAnim(false), 1200);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md transition-all flex flex-col overflow-hidden group">
      {/* Image Container */}
      <div className="relative aspect-square bg-slate-100 overflow-hidden flex items-center justify-center">
        {product.image ? (
          <img
            src={product.image}
            alt={product.name}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-slate-400 p-4">
            <Package className="w-12 h-12 stroke-[1.5] mb-1 text-slate-300" />
            <span className="text-xs font-medium text-slate-400">CareMart Quality</span>
          </div>
        )}

        {/* Stock Badge */}
        <div className="absolute top-3 left-3 flex flex-col gap-1 items-start">
          {isOutOfStock ? (
            <span className="bg-rose-500/95 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg shadow-xs">
              Out of Stock
            </span>
          ) : isLowStock ? (
            <span className="bg-amber-500/95 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg shadow-xs">
              Low Stock ({currentStock} left)
            </span>
          ) : (
            <span className="bg-emerald-600/95 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg shadow-xs">
              In Stock
            </span>
          )}
        </div>

        {/* Category Badge */}
        {product.category && (
          <div className="absolute top-3 right-3 bg-white/90 backdrop-blur-xs text-slate-700 text-[11px] font-semibold px-2 py-0.5 rounded-md shadow-xs">
            {product.category}
          </div>
        )}
      </div>

      {/* Content */}
      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
        <div>
          {product.brand && (
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider block mb-1">
              {product.brand}
            </span>
          )}
          <h3 className="font-semibold text-slate-900 text-base leading-snug line-clamp-2">
            {product.name}
          </h3>
        </div>

        {/* Price & Unit Selection */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-baseline justify-between">
            <div>
              <span className="text-xs text-slate-500 font-medium">Price: </span>
              <span className="text-lg font-bold text-slate-900 tabular-nums">
                Rs. {activeUnit.salePrice.toLocaleString()}
              </span>
            </div>
            <span className="text-xs text-slate-500">per {activeUnit.unitName}</span>
          </div>

          {unitsList.length > 1 && (
            <div className="flex gap-1 overflow-x-auto pb-1 no-scrollbar">
              {unitsList.map((u, idx) => (
                <button
                  key={u.unitName}
                  onClick={() => {
                    setSelectedUnitIdx(idx);
                    setQuantity(1);
                  }}
                  className={`text-xs px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors ${
                    selectedUnitIdx === idx
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {u.unitName}
                </button>
              ))}
            </div>
          )}

          {/* Add to Bag Controls */}
          <div className="flex items-center gap-2 pt-1">
            <div className="flex items-center border border-slate-200 rounded-xl bg-slate-50 overflow-hidden">
              <button
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={isOutOfStock || effectiveMax <= 0}
                className="px-2.5 py-2 text-slate-600 hover:bg-slate-200 disabled:opacity-40 transition-colors text-sm font-bold"
              >
                -
              </button>
              <span className="w-8 text-center text-sm font-bold text-slate-900 tabular-nums">
                {isOutOfStock ? 0 : quantity}
              </span>
              <button
                onClick={() => setQuantity((q) => Math.min(effectiveMax || 1, q + 1))}
                disabled={isOutOfStock || effectiveMax <= 0 || quantity >= effectiveMax}
                className="px-2.5 py-2 text-slate-600 hover:bg-slate-200 disabled:opacity-40 transition-colors text-sm font-bold"
              >
                +
              </button>
            </div>

            <button
              onClick={handleAdd}
              disabled={isOutOfStock || effectiveMax <= 0}
              className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl font-semibold text-sm transition-all shadow-xs ${
                isOutOfStock || effectiveMax <= 0
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : addedAnim
                  ? 'bg-emerald-700 text-white scale-95'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 shadow-emerald-600/20'
              }`}
            >
              {addedAnim ? (
                <>
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>Added!</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Add to Bag</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

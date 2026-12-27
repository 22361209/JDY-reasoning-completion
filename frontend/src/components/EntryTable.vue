<template>
  <MaterialCreate v-if="accept && canCreate" @close="accept=undefined" @created="created" />
  <TableCore :fill-width="/^(other-stock-|stock-count)/.test(testPrefix)"
    ref="table"
    kind="entry" table-label="物料明细"
    test-id="entry-table-core"
    frame-class="entry-table"
    table-class="entry-native-table"
    :layout-key="`bld:entry-columns:${testPrefix}:${tradeForm ? 'codes-v3' : 'OWN'}`"
    :legacy-layout-key="tradeForm ? `bld:entry-columns:${testPrefix}:${legacyMode}` : undefined"
    :columns="entryCoreColumns"
    :filter-value="entryColumnValue"
    :rows="lines"
    :row-key="entryRowKey"
    :max-resize-width="420"
    :row-class="entryRowClass"
    :row-attrs="entryRowAttrs"
    :row-draggable="false"
    :cell-attrs="entryCellAttrs"
    @column-bulk-fill="openEntryBulkFill"
    @row-dragstart="handleEntryRowDragstart"
    @row-dragover="handleEntryRowDragover"
    @row-drop="handleEntryRowDrop"
    @row-dragend="handleEntryRowDragend"
  >
    <template #cell="{ row: line, column, rowIndex: lineIndex }">
      <span v-if="column.key==='productName' && urgentLine(line.lineNo??lineIndex+1)" class="urgent-flag">{{urgentLine(line.lineNo??lineIndex+1)}}</span>
            <template v-if="!line.productCode && !(column.key === 'priceSource' && (line.priceHint || line.mappingRequired)) && ['stockAvailable','stockOnHand','stockReserved','stockInTransit','priceSource','partnerMaterialName','taxRate','taxAmount','amount','priceTaxTotal','taxInclusiveUnitPrice','executedQty','remainingQty','pendingReviewQty'].includes(column.key)"></template>
            <template v-else-if="tradeForm && column.key === 'partnerMaterialCode'">
              <input v-if="isDraft && !sourceLockedLines && !sourceLocked(line) && canLookup(tradeForm)" :value="line.partnerMaterialCode" :placeholder="line.productCode ? '未维护' : ''" @paste="handleEntryPaste($event,lineIndex)"
                @change="lookup(tradeForm,line,($event.target as HTMLInputElement).value); emit('markDirty')" />
              <span v-else>{{ line.partnerMaterialCode || (line.productCode ? '未维护' : '') }}</span>
              <button v-if="businessMode==='PARTNER' && isDraft && !sourceLockedLines && !sourceFixedQuantities && !sourceLocked(line)" type="button"
                class="selector-trigger" aria-label="选择物料" title="选择物料" @mousedown.prevent @click="emit('openMasterSelectorDialog','product',selectorIdForLine(lineIndex,'product'),line.productCode)">…</button>
            </template>
            <span v-else-if="column.key === 'partnerMaterialName'">{{ line.partnerMaterialName || '未维护' }}</span>
            <span v-else-if="tradeForm && column.key === 'priceSource'">
              <button v-if="(line.mappingRequired || (line.openSourcePrice && line.unitPrice==null)) && isDraft && canLookup(tradeForm)" type="button" @click="lookup(tradeForm,line);emit('markDirty')">选择{{ partnerLabels(tradeForm.tradeType).code }}</button>
              <span v-else>{{ line.priceHint || labels[line.priceSource || (line.unitPrice == null ? 'UNPRICED' : 'MANUAL')] }}</span>
              <template v-if="line.productCode && isDraft && !sourceLockedLines && !priceLocked(line)">
                <button class="entry-inline-pill" type="button" @click="line.taxIncluded=!line.taxIncluded; handleManualUnitPriceInput(lineIndex)">{{ line.taxIncluded ? '含税' : '未税' }}</button>
                <button v-if="line.partnerMappingId" type="button" @click="clearPrice(line,true); emit('markDirty')">解绑</button>
                <button v-if="canReadHistory(line) && !tradeForm.tradeType?.startsWith('purchase')" type="button" @click="lookup(tradeForm,line,undefined,true).then(changed=>{if(changed) emit('markDirty')})">历史成交</button>
              </template>
            </span>
            <template v-else-if="column.key === 'productCode'">
              <DualTrackMaterialPicker :key="catalogScope + selectorIdForLine(lineIndex,'product')"
                :model-value="line.productCode" :test-id="lineProductTestId(lineIndex)" :selector-id="selectorIdForLine(lineIndex,'product')"
                :disabled="!isDraft || sourceLockedLines || sourceFixedQuantities || sourceLocked(line)" :items="items" :categories="categories"
                :can-stock="canStock" :can-create="canCreate" :message="catalogMessage" @load="load()"
                @create="accept=$event" @paste="handleEntryPaste($event,lineIndex)" @navigate="handleLineCellKeydown($event,lineIndex)"
                @update:model-value="editProduct(line,lineIndex,$event)"
                @choose="chooseProducts(line,lineIndex,$event)" @focus-quantity="focusQuantity(line)" />
            </template>
            <span v-else-if="column.key === 'rowNo'" class="entry-row-no">
              <span class="entry-row-no__value">{{ lineLineNo(line, lineIndex) }}</span>
              <span class="entry-row-no__quick-actions">
                <button
                  v-if="!sourceLockedLines && !sourceFixedQuantities"
                  type="button"
                  :disabled="!isDraft"
                  :data-testid="lineInsertTestId(lineIndex)"
                  data-action="add" title="在下方新增行"
                  @click.stop="insertLineAfter(lineIndex)"
                >+</button>
                <button
                  type="button"
                  :disabled="!isDraft || sourceFixedQuantities"
                  :data-testid="lineDeleteTestId(lineIndex)"
                  data-action="remove" title="删除本行"
                  @click.stop="removeEntry(lineIndex)"
                >-</button>
              </span>
            </span>
            <span v-else-if="column.key === 'partyCode'" class="entry-cell-value" :data-testid="columnCellTestId(column.key, lineIndex)">{{ partyCodeForLine }}</span>
            <input
              v-else-if="column.key === 'customerMaterialCode'"
              v-model="line.customerMaterialCode"
              :disabled="!isDraft || sourceLockedLines"
              :data-testid="lineCustomerMaterialCodeTestId(lineIndex)"
              @input="emit('markDirty')"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
            <input
              v-else-if="column.key === 'supplierMaterialCode'"
              v-model="line.supplierMaterialCode"
              :disabled="!isDraft || sourceLockedLines"
              :data-testid="lineSupplierMaterialCodeTestId(lineIndex)"
              @input="emit('markDirty')"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
            <input
              v-else-if="column.key === 'customerOrderNo'"
              v-model="line.customerOrderNo"
              :disabled="!isDraft || sourceLockedLines"
              :data-testid="lineCustomerOrderNoTestId(lineIndex)"
              @input="emit('markDirty')"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
            <span v-else-if="column.key === 'productName'" class="entry-cell-value">{{ productInfo(line).name }}</span>
            <span v-else-if="column.key === 'spec'" class="entry-cell-value">{{ productInfo(line).spec }}</span>
            <span v-else-if="column.key === 'unit'" class="entry-cell-value">{{ productInfo(line).unit }}</span>
            <span v-else-if="column.key === 'netWeight'" class="entry-cell-value entry-cell-value--number">{{ formatOptionalWeight(productInfo(line).netWeight) }}</span>
            <span v-else-if="column.key === 'grossWeight'" class="entry-cell-value entry-cell-value--number">{{ formatOptionalWeight(productInfo(line).grossWeight) }}</span>
            <template v-else-if="column.key === 'warehouse'">
              <span class="master-selector in-cell">
                <input
                  v-model="line.warehouseCode"
                  :disabled="!isDraft || sourceLockedLines || sourceFixedQuantities"
                  :data-testid="lineWarehouseTestId(lineIndex)"
                  :data-entry-selector="selectorIdForLine(lineIndex, 'warehouse')"
                  @focus="emit('searchMasterOptions', 'warehouse', line.warehouseCode, selectorIdForLine(lineIndex, 'warehouse'))"
                  @input="emit('handleMasterInput', 'warehouse', line.warehouseCode, selectorIdForLine(lineIndex, 'warehouse'))"
                  @keydown="handleLineCellKeydown($event, lineIndex, selectorIdForLine(lineIndex, 'warehouse'))"
                />
                <button
                  class="master-selector__open"
                  type="button"
                  :disabled="!isDraft || sourceLockedLines || sourceFixedQuantities"
                  :data-testid="`${lineWarehouseTestId(lineIndex)}-open-selector`"
                  title="整列表选择"
                  aria-label="整列表选择"
                  @mousedown.prevent
                  @click="emit('openMasterSelectorDialog', 'warehouse', selectorIdForLine(lineIndex, 'warehouse'), line.warehouseCode)"
                >…</button>
                <span v-if="!sourceFixedQuantities && activeSelector === selectorIdForLine(lineIndex, 'warehouse')" class="master-selector__menu">
                  <em v-if="selectorMessage">{{ selectorMessage }}</em>
                  <button
                    v-for="(option, optionIndex) in selectorOptions"
                    :key="option.code"
                    type="button"
                    :class="{ selected: selectorCursorIndex === optionIndex }"
                    @mousedown.prevent="emit('selectWarehouseOption', option, lineIndex, selectorIdForLine(lineIndex, 'warehouse'))"
                  >
                    <strong>{{ option.code }}</strong>
                    <span>{{ option.name }}</span>
                  </button>
                </span>
              </span>
            </template>
            <template v-else-if="column.key === 'targetWarehouse'">
              <span class="master-selector in-cell">
                <input
                  v-model="line.targetWarehouseCode"
                  :disabled="!isDraft || sourceLockedLines || sourceFixedQuantities"
                  :data-testid="lineTargetWarehouseTestId(lineIndex)"
                  :data-entry-selector="selectorIdForLine(lineIndex, 'target-warehouse')"
                  @focus="emit('searchMasterOptions', 'warehouse', line.targetWarehouseCode || '', selectorIdForLine(lineIndex, 'target-warehouse'))"
                  @input="emit('handleMasterInput', 'warehouse', line.targetWarehouseCode || '', selectorIdForLine(lineIndex, 'target-warehouse'))"
                  @keydown="handleLineCellKeydown($event, lineIndex, selectorIdForLine(lineIndex, 'target-warehouse'))"
                />
                <button
                  class="master-selector__open"
                  type="button"
                  :disabled="!isDraft || sourceLockedLines || sourceFixedQuantities"
                  :data-testid="`${lineTargetWarehouseTestId(lineIndex)}-open-selector`"
                  title="整列表选择"
                  aria-label="整列表选择"
                  @mousedown.prevent
                  @click="emit('openMasterSelectorDialog', 'warehouse', selectorIdForLine(lineIndex, 'target-warehouse'), line.targetWarehouseCode || '')"
                >…</button>
                <span v-if="!sourceFixedQuantities && activeSelector === selectorIdForLine(lineIndex, 'target-warehouse')" class="master-selector__menu">
                  <em v-if="selectorMessage">{{ selectorMessage }}</em>
                  <button
                    v-for="(option, optionIndex) in selectorOptions"
                    :key="option.code"
                    type="button"
                    :class="{ selected: selectorCursorIndex === optionIndex }"
                    @mousedown.prevent="emit('selectTargetWarehouseOption', option, lineIndex, selectorIdForLine(lineIndex, 'target-warehouse'))"
                  >
                    <strong>{{ option.code }}</strong>
                    <span>{{ option.name }}</span>
                  </button>
                </span>
              </span>
            </template>
            <template v-else-if="column.key === 'sourceOrderNo'">
              <button
                v-if="line.sourceOrderNo"
                class="entry-cell-value source-line-link"
                type="button"
                :data-testid="`${lineSourceOrderNoTestId(lineIndex)}-open`"
                @click="emit('traceSourceOrder', line.sourceLineNo, line.sourceOrderNo)"
              >
                {{ line.sourceOrderNo }}
              </button>
              <span v-else class="entry-cell-value">-</span>
            </template>
            <template v-else-if="column.key === 'sourceDeliveryNoticeNo'">
              <button
                v-if="line.sourceDeliveryNoticeNo?.trim()"
                class="entry-cell-value source-line-link"
                type="button"
                :data-testid="`${lineSourceOrderNoTestId(lineIndex)}-delivery-notice-open`"
                :title="`来源发货通知 ${line.sourceDeliveryNoticeNo}${line.sourceDeliveryLineNo == null ? '' : ` / #${line.sourceDeliveryLineNo}`}`"
                @click="emit('traceSourceDeliveryNotice', line.sourceDeliveryLineNo, line.sourceDeliveryNoticeNo)"
              >
                {{ line.sourceDeliveryNoticeNo }}<template v-if="line.sourceDeliveryLineNo != null"> / #{{ line.sourceDeliveryLineNo }}</template>
              </button>
              <span v-else class="entry-cell-value">-</span>
            </template>
            <template v-else-if="column.key === 'sourceLineNo'">
              <button
                v-if="line.sourceOrderNo && line.sourceLineNo"
                class="entry-cell-value source-line-link"
                type="button"
                :data-testid="lineSourceTraceTestId(lineIndex)"
                @click="emit('traceSourceOrder', line.sourceLineNo, line.sourceOrderNo)"
              >
                {{ lineSourceLineNo(line) }}
              </button>
              <span v-else class="entry-cell-value">-</span>
            </template>
            <input v-else-if="column.key === 'scrapQty'" v-model="line.scrapQty" type="text" inputmode="decimal"
              class="entry-number-input" placeholder="0" :disabled="!isDraft || sourceFixedQuantities"
              :data-testid="`product-in-scrap-qty-${lineIndex}`" @keydown="handleLineCellKeydown($event, lineIndex)" @input="emit('markDirty')" />
            <input v-else-if="column.key === 'scrapReason'" v-model.trim="line.scrapReason" type="text"
              maxlength="1000" placeholder="报废时必填" :disabled="!isDraft || sourceFixedQuantities"
              :data-testid="`product-in-scrap-reason-${lineIndex}`" @keydown="handleLineCellKeydown($event, lineIndex)" @input="emit('markDirty')" />
            <template v-else-if="column.key === 'qty'">
            <span class="qty-with-hint">
            <input
              :value="!line.productCode && line.qty === 0 ? '' : !isDraft || sourceFixedQuantities ? formatQty(line.qty) : line.qty"
              class="entry-number-input"
              :disabled="!isDraft || sourceFixedQuantities"
              :data-testid="lineQtyTestId(lineIndex)"
              @input.capture="line.qty=($event.target as HTMLInputElement).value"
              @input="emit('markDirty')"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
            <span v-if="shortage(line.qty,0) && warnings.has(stockKey(line))" class="stock-hint" role="img" aria-label="超过当前仓可用量"
              :title="warnings.get(stockKey(line))">⚠</span>
            </span>
            </template>
            <template v-else-if="column.key === 'executedQty'">
              <button
                v-if="line.downstreamDocs?.length"
                class="entry-cell-value entry-cell-value--number source-line-link"
                type="button"
                :data-testid="lineDownstreamTraceTestId(lineIndex)"
                @click="emit('openDownstreamTrace', line, lineIndex)"
              >
                {{ lineExecutedQty(line) }}
              </button>
              <span v-else class="entry-cell-value entry-cell-value--number">{{ lineExecutedQty(line) }}</span>
            </template>
            <span v-else-if="column.key === 'remainingQty'" class="line-lifecycle-state">
              {{ lineRemainingQty(line) }}
              <small v-if="displayLineCloseStatus && line.lineCloseStatus === 'CLOSED'">已关闭</small>
              <small v-if="line.lineFrozenStatus === 'FROZEN'">已冻结</small>
            </span>
            <span v-else-if="column.key === 'stockOnHand'" class="entry-cell-value entry-cell-value--number">{{ formatQty(line.stockOnHand) }}</span>
            <span v-else-if="column.key === 'stockReserved'" class="entry-cell-value entry-cell-value--number">{{ formatQty(line.stockReserved) }}</span>
            <span v-else-if="column.key === 'stockAvailable'" class="entry-cell-value entry-cell-value--number">{{ formatQty(line.stockAvailable) }}</span>
            <span v-else-if="column.key === 'stockInTransit'" class="entry-cell-value entry-cell-value--number">{{ formatQty(line.stockInTransit) }}</span>
            <input
              v-else-if="column.key === 'unitPrice'"
              :value="!line.productCode && !line.unitPrice ? '' : editingPrice === line ? line.unitPrice : formatNumber(String(line.unitPrice ?? ''), 'unitPrice')"
              @focus="editingPrice = line" @blur="editingPrice = undefined"
              @input.capture="line.unitPrice=($event.target as HTMLInputElement).value"
              :placeholder="line.productCode ? '未取价' : ''"
              class="entry-number-input"
              :disabled="!isDraft || sourceLockedLines || (!!tradeForm && priceLocked(line))"
              :data-testid="linePriceTestId(lineIndex)"
              @input="handleManualUnitPriceInput(lineIndex)"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
            <span v-else-if="column.key === 'taxInclusiveUnitPrice'" class="entry-cell-value entry-cell-value--number" :data-testid="lineTaxInclusiveUnitPriceTestId(lineIndex)">{{ formatAmount(lineTaxInclusiveUnitPrice(line)) }}</span>
            <input
              v-else-if="column.key === 'taxRate'"
              :value="!isDraft || sourceLockedLines || (tradeForm && priceLocked(line)) ? displayField('taxRate',line.taxRate) : line.taxRate"
              @input.capture="line.taxRate=($event.target as HTMLInputElement).value"
              class="entry-number-input"
              :disabled="!isDraft || sourceLockedLines || (!!tradeForm && priceLocked(line))"
              :data-testid="lineTaxRateTestId(lineIndex)"
              @input="handleManualUnitPriceInput(lineIndex)"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
            <span v-else-if="column.key === 'amount'" class="entry-cell-value entry-cell-value--number" :data-testid="lineAmountTestId(lineIndex)">{{ formatAmount(lineAmount(line)) }}</span>
            <span v-else-if="column.key === 'taxAmount'" class="entry-cell-value entry-cell-value--number" :data-testid="lineTaxAmountTestId(lineIndex)">{{ formatAmount(lineTaxAmount(line)) }}</span>
            <span v-else-if="column.key === 'priceTaxTotal'" class="entry-cell-value entry-cell-value--number" :data-testid="linePriceTaxTotalTestId(lineIndex)">{{ formatAmount(linePriceTaxTotal(line)) }}</span>
            <span
              v-else-if="column.key === 'planDeliveryDate'"
              class="entry-date-cell"
              :class="{ 'is-disabled': !isDraft || sourceLockedLines }"
            >
              <input
                :value="line.planDeliveryDate || ''"
                :disabled="!isDraft || sourceLockedLines"
                :data-testid="linePlanDeliveryDateTestId(lineIndex)"
                placeholder="2026-05-01"
                @input="line.planDeliveryDate = ($event.target as HTMLInputElement).value; emit('markDirty')"
                @keydown="handleLineDateKeydown($event, line, lineIndex)"
                @blur="commitLineDate(line)"
              />
              <button
                type="button"
                class="entry-date-picker-button"
                :disabled="!isDraft || sourceLockedLines"
                :data-testid="`${linePlanDeliveryDateTestId(lineIndex)}-calendar`"
                title="选择日期"
                @mousedown.prevent
                @click.stop="openLineDatePicker(line, $event)"
              />
            </span>
            <input
              v-else-if="column.key === 'remark'"
              v-model="line.lineRemark"
              :disabled="!isDraft"
              :data-testid="lineRemarkTestId(lineIndex)"
              @input="emit('markDirty')"
              @keydown="handleLineCellKeydown($event, lineIndex)"
            />
      <BillNumberCopy v-if="tradeForm && column.key==='productCode' && line.productCode" :bill-no="line.productCode" label="物料编码" compact />
      <BillNumberCopy v-if="tradeForm && column.key==='partnerMaterialCode' && line.partnerMaterialCode" :bill-no="line.partnerMaterialCode" :label="partnerLabels(tradeForm.tradeType).code" compact />
    </template>
    <template #footer="{columns,cellStyle}">
      <tr class="entry-total-row">
        <td
          v-for="column in columns"
          :key="column.key"
          :class="column.cellClass"
          :style="cellStyle(column)"
          :data-testid="column.key === totalAmountColumnKey ? 'document-total-amount' : undefined"
        >
          <template v-if="column.key === 'rowNo'"><span title="全单合计">合计</span></template>
          <template v-else-if="column.key === 'qty'">{{ totalQty }}</template>
          <template v-else-if="column.key === 'amount'">{{ formatAmount(totalNetAmount) }}</template>
          <template v-else-if="column.key === 'taxAmount'">{{ formatAmount(totalTaxAmount) }}</template>
          <template v-else-if="column.key === 'priceTaxTotal'">{{ formatAmount(totalPriceTaxAmount) }}</template>
        </td>
      </tr>
      <tr v-if="tradeForm" class="fx-total"><td :colspan="columns.length"><TradeBar summary :form="tradeForm" :editable="isDraft" /></td></tr>
    </template>
  </TableCore>

  <div
    v-if="bulkFillColumnKey"
    class="column-bulk-popover"
    :style="{ left: `${bulkFillLeft}px`, top: `${bulkFillTop}px` }"
    data-testid="entry-column-bulk-dialog" @keydown.esc.stop.prevent="closeFloatingPanels"
    @click.stop
    @mousedown.stop
  >
    <template v-if="bulkFillColumnKey === 'planDeliveryDate'">
      <strong>批量填充日期</strong>
      <span class="entry-date-cell column-bulk-date-input">
        <input
          v-model="bulkDateValue"
          data-testid="entry-bulk-date-input"
          placeholder="2026-05-01"
          @keydown.enter.prevent="applyBulkDate"
        />
        <button
          type="button"
          class="entry-date-picker-button"
          title="选择日期"
          @mousedown.prevent
          @click="openBulkDatePicker"
        />
      </span>
      <button type="button" class="primary-action" :disabled="!bulkTargetIndexes.length" data-testid="entry-bulk-date-ok" @click="applyBulkDate">确定</button>
    </template>
    <template v-else-if="bulkFillColumnKey === 'warehouse'">
      <strong>批量填充仓库</strong>
      <input
        v-model="bulkWarehouseValue"
        data-testid="entry-bulk-warehouse-input"
        placeholder="仓库编码"
        @keydown.enter.prevent="applyBulkWarehouse"
      />
      <button type="button" class="primary-action" :disabled="!bulkTargetIndexes.length" data-testid="entry-bulk-warehouse-ok" @click="applyBulkWarehouse">确定</button>
    </template>
    <template v-else-if="bulkFillColumnKey === 'qty'">
      <strong>批量填充数量</strong>
      <input
        v-model="bulkQtyValue"
        class="column-bulk-number-input"
        data-testid="entry-bulk-qty-input"
        placeholder="数量"
        @keydown.enter.prevent="applyBulkQty"
      />
      <button type="button" class="primary-action" :disabled="!bulkTargetIndexes.length || !bulkQtyValue.trim()" data-testid="entry-bulk-qty-ok" @click="applyBulkQty">确定</button>
    </template>
    <template v-else-if="bulkFillColumnKey === 'taxRate'">
      <strong>批量填充税率 %</strong>
      <input v-model.trim="bulkTax" inputmode="decimal" data-testid="entry-bulk-tax-input" @keydown.enter.prevent="applyBulkTax" />
      <button type="button" class="primary-action" :disabled="!validBulkTax || !bulkTargetIndexes.length"
        data-testid="entry-bulk-tax-ok" @click="applyBulkTax">确定</button>
    </template>
    <template v-else-if="bulkFillColumnKey === 'unitPrice' && (!enableSalesPriceBulk || !canReadHistory())">
      <label>单价 <input v-model.trim="bulkManualPrice" inputmode="decimal" data-testid="entry-bulk-manual-price" /></label>
      <button type="button" class="primary-action" :disabled="!validManualPrice || !bulkTargetIndexes.length" @click="applyManualPrice">确定</button>
    </template>
    <template v-else-if="bulkFillColumnKey === 'unitPrice'">
      <strong>单价</strong>
      <select v-model="bulkPriceSourceKey" data-testid="entry-bulk-price-source">
        <option
          v-for="source in bulkPriceSourceOptions"
          :key="source.key"
          :value="source.key"
        >
          {{ source.label }}
        </option>
      </select>
      <select v-model="bulkPriceOperator" class="column-bulk-price-operator" data-testid="entry-bulk-price-operator">
        <option value="+">+</option>
        <option value="-">-</option>
        <option value="*">*</option>
        <option value="/">/</option>
      </select>
      <input
        v-model="bulkPriceFactor"
        class="column-bulk-price-factor"
        data-testid="entry-bulk-price-factor"
        placeholder="系数"
        @keydown.enter.prevent="applyBulkPrice"
      />
      <button type="button" class="primary-action" :disabled="!bulkTargetIndexes.length" data-testid="entry-bulk-price-ok" @click="applyBulkPrice">确定</button>
      <small v-if="bulkPriceMessage" class="column-bulk-message" data-testid="entry-bulk-price-message">{{ bulkPriceMessage }}</small>
    </template>
    <small class="column-bulk-message" role="status" data-testid="entry-bulk-scope">
      {{ bulkTargetIndexes.length ? `仅填充 ${bulkTargetIndexes.length} 条符合条件的可见分录` : "没有符合条件的可见分录" }}
    </small>
  </div>

  <div
    v-if="datePickerOpen"
    class="entry-date-popover"
    :style="{ left: `${datePickerLeft}px`, top: `${datePickerTop}px` }"
    data-testid="entry-date-picker"
    @click.stop
    @mousedown.stop
  >
    <div class="entry-date-popover__head">
      <button type="button" @click="shiftDatePickerMonth(-1)">‹</button>
      <strong>{{ datePickerYear }}年 {{ datePickerMonth + 1 }}月</strong>
      <button type="button" @click="shiftDatePickerMonth(1)">›</button>
    </div>
    <div class="entry-date-popover__week">
      <span v-for="day in weekDays" :key="day">{{ day }}</span>
    </div>
    <div class="entry-date-popover__grid">
      <button
        v-for="day in datePickerDays"
        :key="day.key"
        type="button"
        :class="{ muted: !day.inMonth, selected: day.value === activeDatePickerValue }"
        @click="selectDatePickerDay(day.value)"
      >
        {{ day.label }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {inject as injectCo} from "vue";
import {collaborationKey,flag} from "../modules/collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import {onDocumentMutated} from "../modules/workspace/workspaceEvents";
import { fetchListRows } from "../services/listApi";
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import { shortage, stockKey, stockWarnings } from "../modules/workspace/lineHints";
import DualTrackMaterialPicker from "../shared/ui-constitution/DualTrackMaterialPicker.vue";
import { useMaterialCatalog } from "./useMaterialCatalog";
import MaterialCreate from "./MaterialCreate.vue";
import type { Material } from "../shared/ui-constitution/materialPickerModel";
import type { ProductSelection } from "../services/masterCandidateApi";
import BillNumberCopy from "./BillNumberCopy.vue";
import TradeBar from "./TradeBar.vue";
import { partnerLabels, preferenceKey, readMode, type DisplayMode } from "../app/displayMode";
import type { OrderForm } from "../app/documentModel";
import { canLookup, manual, clearPrice, lookup, labels, bulkEligible, priceLocked, sourceLocked } from "../app/trade";
import { displayField, formatAmount } from "../modules/shell/formatters";
import { adjustedPrice, sumMoney, sumExact, validPrice } from "../app/tradeMath";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { canReadHistory, historyPrices, bucket } from "../app/historyPrice";
import { useSessionStore } from "../stores/session";
import { type SalesUnitPriceSource } from "../services/documentApi";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";
import {
  buildDefaultEntryColumns,
  bulkPriceSourceOptions,
  entryColumnClass,
  isColumnAvailable,
  numericColumns
} from "./entry-table/useEntryTableColumns";
import { captureEntryPasteTargets, type EntryPasteTargets } from "./entry-table/entryPasteTargets";
import { focusAdjacentEntryRow, focusNextEntryCell, insertAndFocusEntryRow } from "./entry-table/entryFocus";
import type { EntryColumn, EntryColumnKey, EntryLine, MasterOption } from "./entry-table/types";
import {
  entryLineAmount,
  entryLineAmountValue,
  entryLineExecutedQty,
  entryLineNo,
  entryLinePriceTaxTotal,
  entryLinePriceTaxTotalValue,
  entryLineRemainingQty,
  entryLineTaxAmount,
  entryLineTaxAmountValue,
  entryLineTaxInclusiveUnitPrice,
  entryProductInfo,
  entrySourceLineNo,
  formatEntryQty,
  formatOptionalWeight
} from "./entry-table/useEntryTableCalculations";
import { createEntryTableTestIds, entryColumnTestIds } from "./entry-table/useEntryTableTestIds";

export type { EntryLine, MasterOption } from "./entry-table/types";

const props = withDefaults(defineProps<{
  productSelection?: ProductSelection;
  canOutput?: boolean;
  tradeForm?: OrderForm;
  lines: EntryLine[];
  testPrefix: string;
  isDraft: boolean;
  dirty?: boolean;
  batchWarehouseCode: string;
  batchPlanDeliveryDate?: string;
  activeSelector: string;
  selectorOptions: MasterOption[];
  selectorMessage?: string;
  selectorCursorIndex: number;
  knownProductOptions: MasterOption[];
  draggingLineIndex: number | null;
  highlightedSourceBillNo: string;
  highlightedSourceLineNo: number | null;
  currentBillNo: string;
  partyCode?: string;
  partyCodeLabel?: string;
  showPartyCodeColumn?: boolean;
  showCustomerMaterialCodeColumn?: boolean;
  showSupplierMaterialCodeColumn?: boolean;
  showCustomerOrderNoColumn?: boolean;
  showSourceLineColumn: boolean;
  showDeliveryNoticeSource?: boolean;
  showExecutionColumns: boolean;
  showTargetWarehouseColumn?: boolean;
  showPlanDeliveryDateColumn?: boolean;
  showStockColumns?: boolean;
  stockColumnMode?: "all" | "availableOnly";
  enableSalesPriceBulk?: boolean;
  salesPriceCustomerCode?: string;
  executionQtyLabel?: string;
  remainingQtyLabel?: string;
  qtyLabel?: string;
  stockAvailableLabel?: string;
  showExecutedQtyColumn?: boolean;
  requiredVisibleColumnKeys?: EntryColumnKey[];
  showPriceAmountColumns?: boolean;
  entryTableColspan: number;
  entryTotalColspan: number;
  totalAmount: string;
  showTaxColumns?: boolean;
  showLineCloseStatus?: boolean;
  sourceLockedLines?: boolean;
  sourceFixedQuantities?: boolean;
}>(), {
  showDeliveryNoticeSource: false,
  showPriceAmountColumns: true,
  sourceLockedLines: false,
  sourceFixedQuantities: false
});

const emit = defineEmits<{
  "update:batchWarehouseCode": [value: string];
  "update:batchPlanDeliveryDate": [value: string];
  applyBatchWarehouse: [lineIndexes: number[]];
  applyBatchPlanDeliveryDate: [lineIndexes: number[]];
  markDirty: [];
  invalidateEntryPaste: [];
  markDirtyPreservingPaste: [];
  manualUnitPriceInput: [lineIndex: number];
  searchMasterOptions: [type: string, keyword: string, selectorId: string];
  handleMasterInput: [type: string, keyword: string, selectorId: string];
  handleSelectorKeydown: [event: KeyboardEvent, selectorId: string];
  openMasterSelectorDialog: [type: string, selectorId: string, keyword: string];
  selectLineProduct: [option: MasterOption, lineIndex: number, selectorId: string];
  selectWarehouseOption: [option: MasterOption, lineIndex: number, selectorId: string];
  selectTargetWarehouseOption: [option: MasterOption, lineIndex: number, selectorId: string];
  entryPaste: [event: ClipboardEvent, lineIndex: number, targets: EntryPasteTargets];
  traceSourceOrder: [sourceLineNo?: number, sourceOrderNo?: string];
  traceSourceDeliveryNotice: [sourceLineNo?: number, sourceNoticeNo?: string];
  openDownstreamTrace: [line: EntryLine, lineIndex: number];
  lineDragStart: [event: DragEvent, lineIndex: number];
  lineDragOver: [event: DragEvent];
  lineDrop: [lineIndex: number];
  lineDragEnd: [];
  insertLineAfter: [lineIndex: number];
  removeLine: [lineIndex: number];
  lineLifecycle: [lineNo: number, action: "close" | "unclose" | "freeze" | "unfreeze"];
  addLine: [];

}>();

const entryRowKeys = new WeakMap<EntryLine, number>();
let nextEntryRowKey = 1;
const bulkPriceManualEditSeq = new WeakMap<EntryLine, number>();
let bulkPriceRequestSeq = 0;
let bulkController:AbortController | undefined;

const {
  selectorIdForLine,
  lineProductTestId,
  lineWarehouseTestId,
  lineTargetWarehouseTestId,
  lineQtyTestId,
  lineSourceLineNoTestId,
  lineSourceOrderNoTestId,
  lineSourceTraceTestId,
  lineDownstreamTraceTestId,
  lineExecutedQtyTestId,
  lineRemainingQtyTestId,
  linePriceTestId,
  lineTaxInclusiveUnitPriceTestId,
  lineTaxRateTestId,
  lineAmountTestId,
  lineTaxAmountTestId,
  linePriceTaxTotalTestId,
  lineRemarkTestId,
  lineCustomerMaterialCodeTestId,
  lineSupplierMaterialCodeTestId,
  lineCustomerOrderNoTestId,
  linePlanDeliveryDateTestId,
  lineDeleteTestId,
  lineInsertTestId,
  columnCellTestId
} = createEntryTableTestIds(() => props.testPrefix);

import { useEntryGrid, validBatchQuantity } from "../modules/entry/useEntryPaste";
const outbound:Record<string,string> = {
  "sales-out":"salesOut", "material-issue":"materialIssue", "purchase-return":"purchaseReturn",
  "stock-transfer":"stockTransfer", "stock-count-loss":"stockCountLoss", "other-stock-out":"otherStockOut"
};
import { formatNumber } from "../shared/ui-constitution/numberFormat";
const editingPrice = shallowRef<EntryLine>();
const stockSession=useSessionStore();
const {scope:catalogScope,items,categories,canCreate,canStock,accept,created,load,resolve,message:catalogMessage} =
  useMaterialCatalog(()=>props.productSelection,()=>[props.currentBillNo,props.isDraft,props.sourceLockedLines,props.sourceFixedQuantities]);
function editProduct(line: EntryLine, index: number, code: string) {
  if (!props.isDraft || props.sourceLockedLines || props.sourceFixedQuantities || props.lines[index] !== line || sourceLocked(line)) return;
  line.productCode = code;
  emit("handleMasterInput", "product", code, selectorIdForLine(index, "product"));
}
function chooseProducts(line:EntryLine,index:number,rows:Material[]) {
  if (!props.isDraft || props.sourceLockedLines || props.sourceFixedQuantities || props.lines[index]!==line || sourceLocked(line)) return;
  const selected=resolve(rows);
  for (const [offset,option] of selected.entries()) {
    const target=index+offset;
    if (offset) {
      const length=props.lines.length;
      emit("insertLineAfter",target-1);
      if (props.lines.length!==length+1) return;
    }
    emit("selectLineProduct",option,target,selectorIdForLine(target,"product"));
  }
}
function focusQuantity(line:EntryLine) {
  const index=props.lines.indexOf(line);
  if (index<0 || !props.isDraft) return;
  const input=table.value?.$el.querySelector('[data-testid="'+CSS.escape(lineQtyTestId(index))+'"]:enabled');
  if (!input) return;
  input.focus({ preventScroll: true });
  input.select();
  // A custom layout may put quantity outside the scrollport.
  const viewport = input.closest(".table-core-inner")?.getBoundingClientRect();
  const cell = input.getBoundingClientRect();
  if (viewport && (cell.right > viewport.right || cell.left < viewport.left ||
      cell.top < viewport.top || cell.bottom > viewport.bottom)) {
    input.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
const stockRevision=ref(0);
onBeforeUnmount(onDocumentMutated(event=>{
  if(event.accountSetId===stockSession.accountSetId.value) stockRevision.value++;
}));
const stockScope=computed(()=>props.isDraft && outbound[props.testPrefix] && stockSession.hasPermission("inventory.stock.view")
  ? JSON.stringify([stockRevision.value,stockSession.masterDataSessionKey.value,stockSession.accountSetId.value,props.testPrefix,props.currentBillNo,
      [...stockSession.permissionCodes.value].sort()]) : "");
const available=ref(new Map<string,string>());
const knownStock=computed(()=>{
  const stock=new Map<string,string>();
  if (stockScope.value) for (const line of props.lines) {
    if (!stockRevision.value && line.stockAvailable!=null && line.stockProduct===line.productCode && line.stockWarehouse===line.warehouseCode)
      stock.set(stockKey(line),String(line.stockAvailable));
  }
  return stock;
});
const warnings=computed(()=>stockScope.value ? stockWarnings(props.lines,new Map([...available.value,...knownStock.value])) : new Map<string,string>());
const stockKeys=computed(()=>JSON.stringify([...new Set(props.lines.filter(l=>l.productCode?.trim() && l.warehouseCode?.trim() && !knownStock.value.has(stockKey(l))).map(stockKey))].sort()));
const legacyMode=computed(() => props.tradeForm ? readMode(preferenceKey(stockSession.authenticatedUsername.value,stockSession.accountSetId.value,props.tradeForm.tradeType!)) : "OWN");
const businessMode=computed<DisplayMode>(() => {
  const columns=table.value?.rendered ?? [];
  const partner=columns.some(c=>c.key==="partnerMaterialCode");
  return partner ? (columns.some(c=>c.key==="productCode") ? "BOTH" : "PARTNER") : "OWN";
});
const beginUndo=useEntryGrid({rows:()=>props.lines,party:()=>props.tradeForm ?? {},editable:()=>props.isDraft,dirty:()=>emit("markDirty"),mode:()=>props.tradeForm ? businessMode.value : "BOTH",
  add:()=>{if(!props.sourceLockedLines && !props.sourceFixedQuantities && !table.value?.activeCount) appendLine();}});
const table = ref<InstanceType<typeof TableCore> | null>(null);
// Run before DocumentTabHost restores an existing tab's own scroll position.
onMounted(() => {
  const viewport = table.value?.$el.querySelector(".table-core-inner");
  if (viewport) viewport.scrollLeft = 0;
});
const bulkFillColumnKey = ref<EntryColumnKey | "">("");
const bulkFillLeft = ref(0);
const bulkFillTop = ref(0);
const bulkDateValue = ref("");
const bulkWarehouseValue = ref("");
const bulkQtyValue = ref("");
const bulkManualPrice = ref("");
const validManualPrice = computed(()=>validPrice(bulkManualPrice.value));
const bulkTax = ref("");
const validBulkTax = computed(() => /^(?:\d{1,2}(?:\.\d{1,4})?|100(?:\.0{1,4})?)$/.test(bulkTax.value));
const bulkPriceSourceKey = ref("defaultPrice");
const bulkPriceOperator = ref("+");
const bulkPriceFactor = ref("0");
const bulkPriceMessage = ref("");
const datePickerOpen = ref(false);
type DatePickerTarget = { type: "line"; line: EntryLine } | { type: "bulk" };
const datePickerTarget = shallowRef<DatePickerTarget | null>(null);
const datePickerLeft = ref(0);
const datePickerTop = ref(0);
const datePickerYear = ref(new Date().getFullYear());
const datePickerMonth = ref(new Date().getMonth());
const weekDays = ["一", "二", "三", "四", "五", "六", "日"];
const displayLineCloseStatus = computed(() => props.showLineCloseStatus !== false);

const entryCoreColumns = computed<TableCoreColumn[]>(() => buildDefaultEntryColumns(props,props.tradeForm ? "OWN" : undefined)
  .filter(column => isColumnAvailable(column, props) && !(props.tradeForm && ["customerMaterialCode","supplierMaterialCode"].includes(column.key)))
  .map(column => ({
    ...column,
    ...entryColumnTestIds("entry", column.key),
    minWidth: column.key === "rowNo" ? column.width : 64,
    align: numericColumns.has(column.key) ? "right" : "left",
    bulkFillable: canBulkFill(column),
    bulkFillActive: bulkFillColumnKey.value === column.key,
    headerClass: entryColumnClass(column),
    cellClass: entryColumnClass(column)
  })));

function canBulkFill(column: EntryColumn) {
  return Boolean(column.bulkFillable) && props.isDraft
    && (!props.sourceLockedLines || column.key === "qty")
    && (!props.sourceFixedQuantities || !["warehouse", "qty"].includes(column.key));
}

// Match the grid's live filter while keeping original document indexes for parent events.
const bulkTargetIndexes = computed(() => {
  const grid = table.value;
  const key = bulkFillColumnKey.value;
  if (!grid || !key || !grid.rendered.some(column => column.key === key && column.bulkFillable)) return [];
  const indexes: number[] = [];
  props.lines.forEach((line, index) => {
    const eligible = line.productCode?.trim() || (key !== "unitPrice" && line.productName?.trim());
    if (key === "taxRate" && (!line.productCode?.trim() || priceLocked(line))) return;
    if (eligible && (key !== "unitPrice" || bulkEligible(line) && (props.enableSalesPriceBulk !== true || canReadHistory(line))) && grid.rowVisible(line, index)) indexes.push(index);
  });
  return indexes;
});

const totalQty = computed(() => formatQty(sumExact(props.lines.map(line => line.qty), 6)));
const previewPriceAmounts = computed(() => Boolean(props.isDraft || props.dirty));
const totalNetAmount = computed(() => sumMoney(props.lines.map(line => entryLineAmountValue(line, previewPriceAmounts.value))));
const totalTaxAmount = computed(() => sumMoney(props.lines.map(line => entryLineTaxAmountValue(line, previewPriceAmounts.value))));
const totalPriceTaxAmount = computed(() => sumMoney(props.lines.map(line => entryLinePriceTaxTotalValue(line, previewPriceAmounts.value))));
const totalAmountColumnKey = computed<EntryColumnKey>(() => props.showTaxColumns ? "priceTaxTotal" : "amount");
const partyCodeForLine = computed(() => props.partyCode ?? "");
const activeDatePickerValue = computed(() => {
  if (datePickerTarget.value?.type === "line") {
    return normalizeDateInput(datePickerTarget.value.line.planDeliveryDate || "");
  }
  return normalizeDateInput(bulkDateValue.value);
});
const datePickerDays = computed(() => {
  const first = new Date(datePickerYear.value, datePickerMonth.value, 1);
  const startOffset = (first.getDay() + 6) % 7;
  const start = new Date(datePickerYear.value, datePickerMonth.value, 1 - startOffset);
  return Array.from({ length: 42 }, (_, index) => {
    const current = new Date(start);
    current.setDate(start.getDate() + index);
    const value = formatDateValue(current);
    return {
      key: value,
      value,
      label: String(current.getDate()),
      inMonth: current.getMonth() === datePickerMonth.value
    };
  });
});

watch([stockScope,stockKeys],([scope,keys],[prior],cleanup)=>{
  if (scope!==prior) available.value.clear();
  if (!scope || !stockSession.accountSetId.value) return;
  const accountSetId=stockSession.accountSetId.value;
  const controller=new AbortController();
  const {signal}=controller;
  const pairs:string[]=JSON.parse(keys);
  for (const key of available.value.keys()) if (!pairs.includes(key)) available.value.delete(key);
  const timer=setTimeout(async ()=>{
    const names=new Map<string,string>();
    for (const key of pairs) {
      if (signal.aborted) return;
      if (available.value.has(key)) continue;
      const [productCode,warehouseCode]=key.split("\0");
      // The inventory list identifies warehouses by name. Never use an ambiguous match.
      const exact=(value:string)=>({operator:"等于",value});
      const base={keyword:"",page:1,pageSize:2};
      let name=names.get(warehouseCode);
      if (!name) {
        const warehouse=await fetchMasterCandidates("warehouse-master-selector",{...base,columnFilters:{code:exact(warehouseCode)}},signal);
        name=String(warehouse.data?.rows[0]?.name ?? "");
        if (signal.aborted || !name || warehouse.data?.rows[0]?.code!==warehouseCode) continue;
        const unique=await fetchMasterCandidates("warehouse-master-selector",{...base,columnFilters:{name:exact(name)}},signal);
        if (signal.aborted || unique.data?.total!==1 || unique.data.rows[0]?.code!==warehouseCode) continue;
        names.set(warehouseCode,name);
      }
      const result=await fetchListRows("inventory-query-list",{...base,columnFilters:{code:exact(productCode),warehouse:exact(name)}},
        {signal,parseResponse:text=>JSON.parse(text,(key,value,ctx?:{source?:string})=>key==="available" && typeof value==="number"?ctx?.source ?? String(value):value)});
      if (signal.aborted || scope!==stockScope.value || accountSetId!==stockSession.accountSetId.value) return;
      if (!result.ok) { if (result.status===409 || result.status===403) return; continue; }
      const row=result.data?.total===1 ? result.data.rows[0] : undefined;
      available.value.set(key,result.data?.total===0 ? "0" : row?.code===productCode && row.warehouse===name ? String(row.available) : "");
    }
  },250);
  cleanup(()=>{clearTimeout(timer);controller.abort();});
},{immediate:true});
watch([
  () => table.value?.storageKey,
  () => props.currentBillNo,
  () => props.lines.slice(),
  () => props.isDraft,
  () => props.sourceLockedLines,
  () => props.sourceFixedQuantities
], closeFloatingPanels);
watch([() => props.currentBillNo, () => props.lines], () => table.value?.clearFilters());
onBeforeUnmount(closeFloatingPanels);

function entryColumnValue(line: EntryLine, { key }: TableCoreColumn, index: number) {
  if (!line.productCode && key !== "rowNo") return key === "priceSource" ? line.priceHint || "" : "";
  switch (key) {
    case "scrapQty": return line.scrapQty || "0";
    case "scrapReason": return line.scrapReason ?? "";
    case "rowNo":
      return String(lineLineNo(line, index));
    case "partyCode":
      return partyCodeForLine.value;
    case "partnerMaterialCode": return line.partnerMaterialCode || "未维护";
    case "partnerMaterialName": return line.partnerMaterialName || "未维护";
    case "priceSource": return labels[line.priceSource ?? "UNPRICED"];
    case "productCode":
      return line.productCode;
    case "productName":
      return productInfo(line).name;
    case "spec":
      return productInfo(line).spec;
    case "unit":
      return productInfo(line).unit;
    case "netWeight":
      return formatOptionalWeight(productInfo(line).netWeight);
    case "grossWeight":
      return formatOptionalWeight(productInfo(line).grossWeight);
    case "warehouse":
      return line.warehouseCode;
    case "targetWarehouse":
      return line.targetWarehouseCode ?? "";
    case "sourceDeliveryNoticeNo":
      return line.sourceDeliveryNoticeNo ? `${line.sourceDeliveryNoticeNo}${line.sourceDeliveryLineNo == null ? "" : ` / #${line.sourceDeliveryLineNo}`}` : "";
    case "sourceOrderNo":
      return line.sourceOrderNo ?? "";
    case "sourceLineNo":
      return lineSourceLineNo(line);
    case "customerMaterialCode":
      return line.customerMaterialCode ?? "";
    case "supplierMaterialCode":
      return line.supplierMaterialCode ?? "";
    case "customerOrderNo":
      return line.customerOrderNo ?? "";
    case "qty":
      return String(line.qty ?? "");
    case "executedQty":
      return lineExecutedQty(line);
    case "remainingQty":
      return lineRemainingQty(line);
    case "stockOnHand":
      return formatQty(line.stockOnHand);
    case "stockReserved":
      return formatQty(line.stockReserved);
    case "stockAvailable":
      return formatQty(line.stockAvailable);
    case "stockInTransit":
      return formatQty(line.stockInTransit);
    case "unitPrice":
      return String(line.unitPrice ?? "");
    case "taxInclusiveUnitPrice":
      return lineTaxInclusiveUnitPrice(line);
    case "taxRate":
      return String(line.taxRate ?? "");
    case "amount":
      return lineAmount(line);
    case "taxAmount":
      return lineTaxAmount(line);
    case "priceTaxTotal":
      return linePriceTaxTotal(line);
    case "planDeliveryDate":
      return line.planDeliveryDate ?? "";
    case "remark":
      return line.lineRemark ?? "";
    default:
      return "";
  }
}

function entryRowClass(line: EntryLine, lineIndex: number) {
  return {
    "is-dragging": props.draggingLineIndex === lineIndex,
    "is-source-target": isHighlightedSourceLine(line, lineIndex)
  };
}

function entryRowKey(line: EntryLine) {
  const existing = entryRowKeys.get(line);
  if (existing !== undefined) {
    return existing;
  }
  const key = nextEntryRowKey;
  nextEntryRowKey += 1;
  entryRowKeys.set(line, key);
  return key;
}

function entryRowAttrs(line: EntryLine, lineIndex: number) {
  return {
    "data-testid": `${props.testPrefix}-entry-row`,
    "data-line-no": lineLineNo(line, lineIndex)
  };
}

function entryCellAttrs(_line: EntryLine, column: TableCoreColumn, lineIndex: number) {
  return {
    "data-testid": columnCellTestId(column.key as EntryColumnKey, lineIndex)
  };
}

function openEntryBulkFill(column: TableCoreColumn, event: MouseEvent) {
  if (!column.bulkFillable || !props.isDraft) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  closeFloatingPanels();
  bulkFillColumnKey.value = column.key as EntryColumnKey;
  bulkFillLeft.value = Math.max(8, Math.min(rect.left, window.innerWidth - (column.key === "unitPrice" ? 610 : 470)));
  bulkFillTop.value = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 160));
  if (column.key === "planDeliveryDate") {
    bulkDateValue.value = normalizeDateInput(props.batchPlanDeliveryDate || bulkDateValue.value) || "";
  }
  if (column.key === "warehouse") {
    bulkWarehouseValue.value = props.batchWarehouseCode || bulkWarehouseValue.value;
  }
  if (column.key === "qty") {
    bulkQtyValue.value = bulkQtyValue.value || "";
  }
  if (column.key === "unitPrice") {
    bulkManualPrice.value = "";
    bulkPriceMessage.value = "";
    bulkPriceSourceKey.value = bulkPriceSourceKey.value || "defaultPrice";
    bulkPriceOperator.value = bulkPriceOperator.value || "+";
    bulkPriceFactor.value = bulkPriceFactor.value || "0";
  }
  document.addEventListener("click", closeFloatingPanels, { once: true });
}

function handleEntryRowDragstart(_line: EntryLine, lineIndex: number, event: DragEvent) {
  if (props.sourceFixedQuantities) { event.preventDefault(); return; }
  emit("lineDragStart", event, lineIndex);
}

function handleEntryRowDragover(_line: EntryLine, _lineIndex: number, event: DragEvent) {
  event.preventDefault();
  emit("lineDragOver", event);
}

function handleEntryRowDrop(_line: EntryLine, lineIndex: number, event: DragEvent) {
  event.preventDefault();
  if (props.sourceFixedQuantities) return;
  emit("lineDrop", lineIndex);
}

function handleEntryRowDragend() {
  emit("lineDragEnd");
}

function closeFloatingPanels() {
  bulkPriceRequestSeq += 1;
  bulkFillColumnKey.value = "";
  datePickerOpen.value = false;
  datePickerTarget.value = null;
  document.removeEventListener("click", closeFloatingPanels);
}

function applyBulkWarehouse() {
  if (props.sourceFixedQuantities) return;
  const value = bulkWarehouseValue.value.trim();
  if (!value) {
    return;
  }
  const indexes = bulkTargetIndexes.value;
  if (!indexes.length) {
    return;
  }
  emit("update:batchWarehouseCode", value);
  const finish=beginUndo();
  indexes.forEach((index) => {
    props.lines[index].warehouseCode = value;
  });
  emit("markDirty");
  emit("applyBatchWarehouse", indexes);
  finish?.();
  closeFloatingPanels();
}

function applyBulkDate() {
  const normalized = normalizeDateInput(bulkDateValue.value);
  if (!normalized) {
    return;
  }
  const indexes = bulkTargetIndexes.value;
  if (!indexes.length) {
    return;
  }
  bulkDateValue.value = normalized;
  emit("update:batchPlanDeliveryDate", normalized);
  const finish=beginUndo();
  indexes.forEach((index) => {
    props.lines[index].planDeliveryDate = normalized;
  });
  emit("markDirty");
  emit("applyBatchPlanDeliveryDate", indexes);
  finish?.();
  closeFloatingPanels();
}

function applyManualPrice() {
  if (!props.isDraft || props.sourceLockedLines || !validManualPrice.value || bulkFillColumnKey.value !== "unitPrice"
      || (props.enableSalesPriceBulk && canReadHistory())) return;
  const indexes=bulkTargetIndexes.value;
  if (!indexes.length) return;
  const finish=beginUndo();
  for (const index of indexes) {
    props.lines[index].unitPrice=bulkManualPrice.value;
    handleManualUnitPriceInput(index);
  }
  emit("markDirty");
  finish?.();
  closeFloatingPanels();
}

function applyBulkTax() {
  if (!props.isDraft || props.sourceLockedLines || !validBulkTax.value || bulkFillColumnKey.value !== "taxRate") return;
  const indexes = bulkTargetIndexes.value;
  if (!indexes.length) return;
  const finish = beginUndo();
  for (const index of indexes) {
    props.lines[index].taxRate = bulkTax.value;
    handleManualUnitPriceInput(index);
  }
  emit("markDirty");
  finish?.();
  closeFloatingPanels();
}

function applyBulkQty() {
  if (props.sourceFixedQuantities || !bulkQtyValue.value.trim()) return;
  const value = bulkQtyValue.value.trim();
  if (!validBatchQuantity(value,props.tradeForm?.tradeType || props.testPrefix)) {
    return;
  }
  const indexes = bulkTargetIndexes.value;
  if (!indexes.length) {
    return;
  }
  const finish=beginUndo();
  indexes.forEach((index) => {
    props.lines[index].qty = value;
  });
  emit("markDirty");
  finish?.();
  closeFloatingPanels();
}

onBeforeUnmount(()=>bulkController?.abort());
async function applyBulkPrice() {
  if (!canReadHistory()) { bulkPriceMessage.value="无历史价格查询权限"; return; }
  const session=useSessionStore();
  const context=()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,props.tradeForm?.currency]);
  const before=context();
  if (!props.tradeForm?.currency) { bulkPriceMessage.value="请先选择币种"; return; }
  const targets = bulkTargetIndexes.value.filter(i=>bulkEligible(props.lines[i]) && canReadHistory(props.lines[i])).map((index) => {
    const line = props.lines[index];
    return {
      line,
      index,
      productId: String(line.productId ?? ""),
      productCode: line.productCode.trim(),
      unitPrice: line.unitPrice, criteria:JSON.stringify(bucket(line)),
      manualEditSeq: bulkPriceManualEditSeq.get(line) ?? 0
    };
  });
  if (!targets.length) {
    bulkPriceMessage.value = "没有可填充的商品行";
    return;
  }
  const customerCode = (props.salesPriceCustomerCode || "").trim();
  if (!customerCode) {
    bulkPriceMessage.value = "请先选择客户";
    return;
  }
  const factor = bulkPriceFactor.value.trim();
  if (!/^-?\d+(?:\.\d{1,6})?$/.test(factor)) {
    bulkPriceMessage.value = "系数格式不正确";
    return;
  }
  const sourceKey = bulkPriceSourceKey.value;
  const operator = bulkPriceOperator.value;
  const requestSeq = bulkPriceRequestSeq + 1;
  bulkPriceRequestSeq = requestSeq;
  emit("invalidateEntryPaste");
  bulkController?.abort();
  bulkController=new AbortController();
  const result = await historyPrices(customerCode,props.tradeForm.currency,targets.map(t=>t.line),bulkController.signal).catch(()=>undefined);
  if (before!==context() || !canReadHistory() || requestSeq !== bulkPriceRequestSeq) return;
  if ((props.salesPriceCustomerCode || "").trim() !== customerCode
    || sourceKey !== bulkPriceSourceKey.value || operator !== bulkPriceOperator.value || factor !== bulkPriceFactor.value.trim()) {
    bulkPriceMessage.value = "客户或批量取价条件已变化，本次结果已忽略";
    return;
  }
  if (!result) {
    bulkPriceMessage.value = "价格来源查询失败";
    return;
  }
  const finish=beginUndo();
  let applied = 0;
  let stale = 0;
  // Only the intersection of original and still-visible rows can receive an async result.
  const currentIndexes = new Map(bulkTargetIndexes.value.map(index => [props.lines[index], index]));
  targets.forEach((target) => {
    const currentIndex = currentIndexes.get(target.line);
    if (
      currentIndex === undefined
      || String(target.line.productId ?? "") !== target.productId
      || target.line.productCode.trim() !== target.productCode
      || target.line.unitPrice !== target.unitPrice || !bulkEligible(target.line) || !canReadHistory(target.line) || JSON.stringify(bucket(target.line))!==target.criteria
      || (bulkPriceManualEditSeq.get(target.line) ?? 0) !== target.manualEditSeq
    ) {
      stale += 1;
      return;
    }
    const productSources=result.get(target.line);
    const source=productSources?.[sourceKey as keyof typeof productSources];
    if (!isPriceSource(source) || !source.available) return;
    const nextPrice=adjustedPrice(source.value,factor,operator);
    if (nextPrice == null || nextPrice===target.line.unitPrice) {
      return;
    }
    emit("manualUnitPriceInput", currentIndex);
    target.line.unitPrice = nextPrice;
    manual(target.line);
    applied += 1;
  });
  if (!applied) {
    bulkPriceMessage.value = stale > 0 ? "目标行已变化，本次批量取价未覆盖" : "选中商品没有可用价格来源";
    return;
  }
  finish?.();
  emit("markDirtyPreservingPaste");
  bulkPriceMessage.value = stale > 0 ? `已填充 ${applied} 行，忽略 ${stale} 行已变化目标` : `已填充 ${applied} 行`;
  closeFloatingPanels();
}

function handleManualUnitPriceInput(lineIndex: number) {
  const line = props.lines[lineIndex];
  if (line) {
    if (props.tradeForm) manual(line);
    bulkPriceManualEditSeq.set(line, (bulkPriceManualEditSeq.get(line) ?? 0) + 1);
  }
  emit("manualUnitPriceInput", lineIndex);
  emit("markDirty");
}

function isPriceSource(value: unknown): value is SalesUnitPriceSource {
  return Boolean(value && typeof value === "object" && "value" in value && "available" in value);
}

function commitLineDate(line: EntryLine) {
  if (!line.planDeliveryDate || !props.isDraft || props.sourceLockedLines || !props.lines.includes(line)) {
    return;
  }
  const normalized = normalizeDateInput(line.planDeliveryDate);
  if (normalized) {
    line.planDeliveryDate = normalized;
    emit("markDirty");
  }
}

function openLineDatePicker(line: EntryLine, event: MouseEvent) {
  if (!props.isDraft || props.sourceLockedLines) {
    return;
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  closeFloatingPanels();
  openDatePicker({ type: "line", line }, line.planDeliveryDate, rect.left, rect.bottom + 4);
}

function openBulkDatePicker(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  openDatePicker({ type: "bulk" }, bulkDateValue.value, rect.left, rect.bottom + 4);
}

function openDatePicker(target: DatePickerTarget, value: string | undefined, left: number, top: number) {
  const parsed = parseDateInput(value || "") ?? new Date();
  datePickerTarget.value = target;
  datePickerYear.value = parsed.getFullYear();
  datePickerMonth.value = parsed.getMonth();
  datePickerLeft.value = Math.max(8, Math.min(left, window.innerWidth - 290));
  datePickerTop.value = Math.max(8, Math.min(top, window.innerHeight - 300));
  datePickerOpen.value = true;
  document.addEventListener("click", closeFloatingPanels, { once: true });
}

function shiftDatePickerMonth(delta: number) {
  const next = new Date(datePickerYear.value, datePickerMonth.value + delta, 1);
  datePickerYear.value = next.getFullYear();
  datePickerMonth.value = next.getMonth();
}

function selectDatePickerDay(value: string) {
  const target = datePickerTarget.value;
  if (!target) {
    return;
  }
  if (target.type === "line") {
    const index = props.lines.indexOf(target.line);
    if (index < 0 || !props.isDraft || props.sourceLockedLines || !table.value?.rowVisible(target.line, index)) {
      closeFloatingPanels();
      return;
    }
    target.line.planDeliveryDate = value;
    emit("markDirty");
  } else {
    bulkDateValue.value = value;
  }
  datePickerOpen.value = false;
  datePickerTarget.value = null;
}

function normalizeDateInput(value: string | undefined) {
  const date = parseDateInput(value || "");
  return date ? formatDateValue(date) : "";
}

function parseDateInput(value: string) {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}

function formatDateValue(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function lineAmount(line: EntryLine) {
  return entryLineAmount(line, previewPriceAmounts.value);
}

function lineTaxAmount(line: EntryLine) {
  return entryLineTaxAmount(line, previewPriceAmounts.value);
}

function linePriceTaxTotal(line: EntryLine) {
  return entryLinePriceTaxTotal(line, previewPriceAmounts.value);
}

function lineTaxInclusiveUnitPrice(line: EntryLine) {
  return entryLineTaxInclusiveUnitPrice(line, previewPriceAmounts.value);
}

function lineExecutedQty(line: EntryLine) {
  return entryLineExecutedQty(line);
}

function lineRemainingQty(line: EntryLine) {
  return entryLineRemainingQty(line);
}

function lineSourceLineNo(line: EntryLine) {
  return entrySourceLineNo(line);
}

function lineLineNo(line: EntryLine, index: number) {
  return entryLineNo(line, index);
}

function isHighlightedSourceLine(line: EntryLine, index: number) {
  return Boolean(
    props.highlightedSourceLineNo
    && props.currentBillNo === props.highlightedSourceBillNo
    && lineLineNo(line, index) === props.highlightedSourceLineNo
  );
}

function formatQty(value: number | string | undefined) {
  return formatEntryQty(value);
}

function productInfo(line: EntryLine) {
  return entryProductInfo(line, props.selectorOptions);
}

function handleEntryPaste(event: ClipboardEvent, startIndex: number) {
  if (!props.isDraft || props.sourceLockedLines || props.sourceFixedQuantities) return;
  const targets = captureEntryPasteTargets(startIndex, () => {
    const grid = table.value;
    if (!grid || !props.isDraft || props.sourceLockedLines || props.sourceFixedQuantities
      || !grid.rendered.some(column => column.key === "productCode" || column.key === "partnerMaterialCode")) return null;
    return {
      lines: props.lines,
      billNo: props.currentBillNo,
      storageKey: grid.storageKey,
      filtered: grid.activeCount > 0,
      rowVisible: grid.rowVisible
    };
  });
  emit("entryPaste", event, startIndex, targets);
}

function removeEntry(index: number) {
  closeFloatingPanels();
  const reset = props.lines.length === 1 && !props.sourceLockedLines && !props.sourceFixedQuantities;
  if (reset && table.value?.activeCount) table.value.clearFilters();
  emit("removeLine", index);
  if (reset) void nextTick(() => table.value?.$el.querySelector("tbody input:enabled")?.focus());
}

function appendLine() {
  closeFloatingPanels();
  void insertAndFocusEntryRow(table.value, props.lines, props.lines.length, () => emit("addLine"));
}

function insertLineAfter(index: number) {
  closeFloatingPanels();
  void insertAndFocusEntryRow(table.value, props.lines, index + 1, () => emit("insertLineAfter", index));
}

function handleLineCellKeydown(event: KeyboardEvent, lineIndex: number, selectorId = "") {
  if ((event.isComposing || event.keyCode===229)) return;
  const selectorWasOpen = Boolean(selectorId && props.activeSelector === selectorId && props.selectorOptions.length > 0);
  if (selectorId) emit("handleSelectorKeydown", event, selectorId);
  if (!props.isDraft || selectorWasOpen || event.defaultPrevented) return;
  const input = event.currentTarget as HTMLInputElement;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    focusAdjacentEntryRow(input, event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key !== "Enter") return;
  event.preventDefault();
  const mayInsert = !props.sourceLockedLines && !props.sourceFixedQuantities;
  const insertShortcut = mayInsert && (event.ctrlKey || event.metaKey);
  if (!insertShortcut && focusNextEntryCell(input)) return;
  // An automatic blank row at the end of a filtered sequence could be invisible.
  if (mayInsert && (insertShortcut || !table.value?.activeCount)) {
    insertLineAfter(lineIndex);
  } else {
    focusAdjacentEntryRow(input, 1, true);
  }
}

function handleLineDateKeydown(event: KeyboardEvent, line: EntryLine, lineIndex: number) {
  if ((event.isComposing || event.keyCode===229)) return;
  if (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp") {
    commitLineDate(line);
  }
  handleLineCellKeydown(event, lineIndex);
}

function urgentLine(no:number){return flag(co?.urgent.value?.lines.find(item=>item.lineNo===no));}
</script>

// One element of another node's array as this node's world view holds it
// ("bands/3" : element 3 of "bands", counted from 1). The C interface lists a
// remote array as one param, its count alone in a df_value (df_world_params), so
// a gate on one element (df_addon.cc, TriggerGate) reads it here. Built on the
// C interface's private header : to propose upstream as a df_world_* reader.
// third-party: The dataflou core

#include "node_internal.h"

using df_internal::to_c;

extern "C" bool palinopsia_world_element(const df_node* n, const char* sku, const char* path, df_value* out,
                                          uint32_t* epoch) {
  if (!n || !n->node || !sku || !path || !out || !epoch) return false;
  const NodeEntry* entry = n->node->world().find_node(sku);
  if (!entry) return false;
  size_t index = 0;
  const auto* arr = resolve_element(entry->params, path, index);
  if (!arr) return false;
  ParamValue x;
  if (arr->value.unknown || !array_get(arr->value, index, x)) return false;
  to_c(x, out);
  *epoch = arr->change_epoch;  // up by one each element that came (PALINOPSIA FIX 3)
  return true;
}

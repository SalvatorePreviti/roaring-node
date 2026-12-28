#ifndef ROARING_NODE_V8_COMPAT_
#define ROARING_NODE_V8_COMPAT_

#include <node.h>

// V8 14.6 (Node 26, ABI 147) requires a type tag on internal fields and externals, and removed
// PropertyCallbackInfo::This(). These helpers keep one spelling for every supported Node version.

namespace v8compat {

  inline v8::Local<v8::External> newExternal(v8::Isolate * isolate, void * value) {
#if NODE_MODULE_VERSION >= 147
    return v8::External::New(isolate, value, v8::kExternalPointerTypeTagDefault);
#else
    return v8::External::New(isolate, value);
#endif
  }

  inline void * getExternalValue(const v8::Local<v8::External> & external) {
#if NODE_MODULE_VERSION >= 147
    return external->Value(v8::kExternalPointerTypeTagDefault);
#else
    return external->Value();
#endif
  }

  inline void * getInternalField(const v8::Local<v8::Object> & object, int index) {
#if NODE_MODULE_VERSION >= 147
    return object->GetAlignedPointerFromInternalField(index, v8::kEmbedderDataTypeTagDefault);
#else
    return object->GetAlignedPointerFromInternalField(index);
#endif
  }

  inline void setInternalField(const v8::Local<v8::Object> & object, int index, void * value) {
#if NODE_MODULE_VERSION >= 147
    object->SetAlignedPointerInInternalField(index, value, v8::kEmbedderDataTypeTagDefault);
#else
    object->SetAlignedPointerInInternalField(index, value);
#endif
  }

  // The accessors are installed on the instances, so the holder is the receiver unless an object inherits from a bitmap.
  template <typename T>
  inline v8::Local<v8::Object> getAccessorTarget(const v8::PropertyCallbackInfo<T> & info) {
#if NODE_MODULE_VERSION >= 147
    return info.HolderV2();
#else
    return info.This();
#endif
  }

}  // namespace v8compat

#endif  // ROARING_NODE_V8_COMPAT_

'use strict';

ObjC.import('AppKit');
ObjC.import('Foundation');

function isNilObj(obj) {
  return !obj || (typeof obj.isNil === 'function' && obj.isNil());
}

function getCount(obj) {
  if (isNilObj(obj)) {
    return 0;
  }
  try {
    var n = Number(obj.count);
    return isNaN(n) ? 0 : n;
  } catch (e) {
    return 0;
  }
}

function getLength(obj) {
  if (isNilObj(obj)) {
    return 0;
  }
  try {
    var n = Number(obj.length);
    return isNaN(n) ? 0 : n;
  } catch (e) {
    return 0;
  }
}

function resolveFilePathFromNSURL(u) {
  if (isNilObj(u) || !u.isFileURL) {
    return null;
  }
  try {
    var fpu = u.filePathURL;
    if (!isNilObj(fpu) && !isNilObj(fpu.path)) {
      var resolved = ObjC.unwrap(fpu.path);
      if (resolved) {
        return String(resolved);
      }
    }
  } catch (e) {
    // Fallback to u.path
  }
  try {
    if (!isNilObj(u.path)) {
      var direct = ObjC.unwrap(u.path);
      if (direct) {
        return String(direct);
      }
    }
  } catch (e) {
    // Ignore
  }
  return null;
}

function run(argv) {
  var outBasePath = argv.length > 0 ? String(argv[0]) : '';
  var allowImageWithText = argv.length > 1 && String(argv[1]) === '1';

  var pb = $.NSPasteboard.generalPasteboard;
  var result = {
    files: [],
    hasText: false,
    imageSaved: null,
    imageExt: null
  };

  if (isNilObj(pb)) {
    return JSON.stringify(result);
  }

  try {
    var types = pb.types;
    var typeCount = getCount(types);
    for (var i = 0; i < typeCount; i++) {
      var t = ObjC.unwrap(types.objectAtIndex(i));
      if (t === 'public.utf8-plain-text' || t === 'NSStringPboardType') {
        var strObj = pb.stringForType($('public.utf8-plain-text'));
        if (isNilObj(strObj)) {
          strObj = pb.stringForType($('NSStringPboardType'));
        }
        if (!isNilObj(strObj)) {
          var plain = ObjC.unwrap(strObj);
          if (plain && String(plain).trim().length > 0) {
            result.hasText = true;
          }
        }
      }
    }
  } catch (e) {
    // Ignore type inspection errors
  }

  var seen = {};
  function addFile(filePath) {
    if (filePath && !seen[filePath]) {
      seen[filePath] = true;
      result.files.push(filePath);
    }
  }

  // 1a. Read file URLs via readObjectsForClasses:options: (MUST pass NSDictionary, NOT JS null!)
  try {
    var classArray = $.NSArray.arrayWithObject($.NSURL);
    var opts = $.NSDictionary.dictionary;
    var urls = pb.readObjectsForClassesOptions(classArray, opts);
    var urlCount = getCount(urls);
    for (var j = 0; j < urlCount; j++) {
      addFile(resolveFilePathFromNSURL(urls.objectAtIndex(j)));
    }
  } catch (e) {
    // Fall through to pasteboardItems / NSFilenamesPboardType
  }

  // 1b. Fallback: inspect pasteboardItems for public.file-url (handles file:///.file/id=... URLs)
  if (result.files.length === 0) {
    try {
      var pbItems = pb.pasteboardItems;
      var itemCount = getCount(pbItems);
      for (var m = 0; m < itemCount; m++) {
        var item = pbItems.objectAtIndex(m);
        var urlStr = item.stringForType($('public.file-url'));
        if (!isNilObj(urlStr)) {
          var parsedUrl = $.NSURL.URLWithString(urlStr);
          addFile(resolveFilePathFromNSURL(parsedUrl));
        }
      }
    } catch (e) {
      // Fall through to NSFilenamesPboardType
    }
  }

  // 1c. Fallback: legacy NSFilenamesPboardType
  if (result.files.length === 0) {
    try {
      var plist = pb.propertyListForType($('NSFilenamesPboardType'));
      var plistCount = getCount(plist);
      for (var k = 0; k < plistCount; k++) {
        var legacyPath = ObjC.unwrap(plist.objectAtIndex(k));
        if (legacyPath) {
          addFile(String(legacyPath));
        }
      }
    } catch (e) {
      // Ignore
    }
  }

  // 2. If no file URLs exist, check for raw clipboard image (screenshot / Copy Image)
  if (result.files.length === 0 && outBasePath && (allowImageWithText || !result.hasText)) {
    try {
      var pngData = pb.dataForType($('public.png'));
      if (getLength(pngData) > 0) {
        var pngPath = outBasePath + '.png';
        if (pngData.writeToFileAtomically($(pngPath), true)) {
          result.imageSaved = pngPath;
          result.imageExt = '.png';
        }
      } else {
        var jpgData = pb.dataForType($('public.jpeg'));
        if (getLength(jpgData) > 0) {
          var jpgPath = outBasePath + '.jpg';
          if (jpgData.writeToFileAtomically($(jpgPath), true)) {
            result.imageSaved = jpgPath;
            result.imageExt = '.jpg';
          }
        } else {
          var tiffData = pb.dataForType($('public.tiff'));
          if (isNilObj(tiffData)) {
            tiffData = pb.dataForType($('NSTIFFPboardType'));
          }
          if (getLength(tiffData) > 0) {
            var rep = $.NSBitmapImageRep.imageRepWithData(tiffData);
            if (!isNilObj(rep)) {
              var pngType = (typeof $.NSBitmapImageFileTypePNG !== 'undefined')
                ? $.NSBitmapImageFileTypePNG
                : 4;
              var converted = rep.representationUsingTypeProperties(pngType, $.NSDictionary.dictionary);
              if (getLength(converted) > 0) {
                var convPath = outBasePath + '.png';
                if (converted.writeToFileAtomically($(convPath), true)) {
                  result.imageSaved = convPath;
                  result.imageExt = '.png';
                }
              }
            }
          }
        }
      }
    } catch (e) {
      // Ignore image read errors
    }
  }

  return JSON.stringify(result);
}

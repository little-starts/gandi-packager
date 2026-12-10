'use strict';

/** Ordinary output keeps Electron's file protocol behavior, including Range. */
exports.registerResources = (protocol, resourcePath) => {
  protocol.registerFileProtocol('project', (request, callback) => {
    try { const file = resourcePath(request.url); callback(file ? {path:file} : {error:-10}); }
    catch { callback({error:-10}); }
  });
};
